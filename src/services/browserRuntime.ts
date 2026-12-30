import Aioli from '@biowasm/aioli';
import type { ToolInvocation } from '../core/workflow/invocations';
import { stepRun } from '../core/workflow/run';
import { detectIsBinaryFile } from '../core/types/detectDataType';
import { makeBinaryDataValue, makeTextDataValue, type DataValue } from '../core/types/dataValue';
import logger from '../core/logger';
import { verifySha256Digest } from './registry/artifactIntegrity';
import { getTool, registry } from './registry/catalog';
import { authorizationHeaders, getAuthorizationAndBaseUrl } from './registry/client';
import type { ToolInput } from './registry/types';

// What a tool gave, by the id of its invocation and the name of each output, and what it said.
export type Outputs = Record<string, Record<string, DataValue>>;
export type Messages = Record<string, string[]>;
// `exitCode` is what the tool ended with, when the worker says it.
export type ToolFinished = (id: string, outputs: Record<string, DataValue>, messages: string[], exitCode?: number) => void;

// The part of the aioli worker this runner uses.
interface Cli {
  mount(file: { name: string; data: string | Blob }): Promise<unknown>;
  exec(tool: string, args: string[]): Promise<{ stdout: string; stderr: string; exitCode?: number }>;
  ls(path: string): Promise<{ size: number } | false>;
  read(options: { path: string; length: number }): Promise<Uint8Array>;
  close(): Promise<void>;
  stdin: string;
}

const blobMap = new Map<string, string>();

async function generateBlob(url: string, type: string, authorization: unknown, expectedDigest: string): Promise<string> {
  const cacheKey = `${url}|${expectedDigest}`;
  const cached = blobMap.get(cacheKey);
  if (cached) return cached;

  try {
    const res = await fetch(url, {
      headers: {
        Accept: type,
        ...authorizationHeaders(authorization as Parameters<typeof authorizationHeaders>[0]),
      },
    });
    if (!res.ok) throw new Error(`Failed to fetch blob: ${res.status} ${res.statusText}`);

    const arrayBuffer = await res.arrayBuffer();
    await verifySha256Digest(arrayBuffer, expectedDigest, url);
    const blob = new Blob([arrayBuffer], { type });
    const blobURL = URL.createObjectURL(blob);
    blobMap.set(cacheKey, blobURL);
    return blobURL;
  } catch (err) {
    console.error('Failed to load authenticated blob:', err);
    throw err;
  }
}

async function getToolBlobs(toolName: string): Promise<{ scriptUrl: string; runtimeFiles: Record<string, string> }> {
  const toolConfig = getTool(toolName);
  if (!toolConfig) throw new Error(`${toolName} is not loaded.`);

  const { authorization, base_url } = await getAuthorizationAndBaseUrl(registry, toolConfig.repo);
  const wasm = toolConfig.runtime.wasm;

  const wasmUrl = `${base_url}/${toolConfig.repo}/blobs/${wasm.wasm_digest}`;
  const jsUrl = `${base_url}/${toolConfig.repo}/blobs/${wasm.js_digest}`;
  const wasmBlob = await generateBlob(wasmUrl, 'application/wasm', authorization, wasm.wasm_digest);
  const jsBlob = await generateBlob(jsUrl, 'application/javascript', authorization, wasm.js_digest);
  const runtimeFiles: Record<string, string> = { [`${toolConfig.bin}.wasm`]: wasmBlob };

  const dataDigest = wasm.data_digest;
  if (dataDigest !== undefined) {
    const dataUrl = `${base_url}/${toolConfig.repo}/blobs/${dataDigest}`;
    runtimeFiles[`${toolConfig.bin}.data`] = await generateBlob(dataUrl, 'application/octet-stream', authorization, dataDigest);
  }

  return { scriptUrl: jsBlob, runtimeFiles };
}

// aioli mounts every file flat into the shared data directory and symlinks it
// from the working directory, so a mount name must be a single path component.
// A name containing a separator makes the symlink step throw ENOENT and takes
// down the whole worker.
function isSafeMountName(name: unknown): name is string {
  if (typeof name !== 'string') return false;
  if (name.length === 0 || name.length > 255) return false;
  if (name.includes('/') || name.includes('\\') || name.includes('\0')) return false;
  if (name === '.' || name === '..') return false;

  return true;
}

// Resolve the name an input file is mounted under.
//
// Recipes may set io.inputs[].filename when a tool dispatches on the file
// extension, or needs to locate a sibling file by name. The declared name is
// appended to the per-invocation prefix rather than replacing it, so the
// extension and any sibling relationship survive while names stay unique
// between nodes. Inputs that declare nothing keep the previous name.
export function resolveInputFileName(uniqueId: string, inputDefinition: Pick<ToolInput, 'name' | 'filename'>): string {
  const fallback = `input-${uniqueId}-${inputDefinition.name}.txt`;
  const declared = inputDefinition.filename;

  if (declared === undefined) return fallback;

  if (!isSafeMountName(declared)) {
    logger.warn(`[resolveInputFileName] Ignoring unusable filename "${declared}" on input "${inputDefinition.name}"`);
    return fallback;
  }

  return `input-${uniqueId}-${declared}`;
}

async function aioliReadFileHelper(CLI: Cli, fileName: string): Promise<DataValue | undefined> {
  const stat = await CLI.ls(fileName);

  if (!stat) {
    logger.warn(`[aioliReadFileHelper] File ${fileName} does not exist`);
    return;
  }

  const buffer = await CLI.read({ path: fileName, length: stat.size });

  if (detectIsBinaryFile(buffer)) return makeBinaryDataValue(buffer);
  return makeTextDataValue(new TextDecoder('utf-8').decode(buffer));
}

// A run stopped by the person. What finished before it stays.
export class Stopped extends Error {
  constructor() {
    super('Stopped');
    this.name = 'Stopped';
  }
}

// Stopping has to end the tool at once. CLI.close() cannot: the worker reads that request only
// when the tool returns. Worker.terminate() can, and aioli does not give out its worker. The
// constructor of Aioli creates the worker before it returns, so for that moment Worker is a class
// that keeps what it creates, and the real one is put back in finally.
function startAioli(tools: unknown[], config: Record<string, unknown>): { cli: Promise<Cli>; worker: Worker | undefined } {
  const Real = globalThis.Worker;
  let worker: Worker | undefined;
  globalThis.Worker = class extends Real {
    constructor(url: string | URL, options?: WorkerOptions) {
      super(url, options);
      worker = this;
    }
  };
  try {
    const cli = new Aioli(tools, config) as Promise<Cli>;
    return { cli, worker };
  } finally {
    globalThis.Worker = Real;
  }
}

// The work, or Stopped as soon as the signal aborts.
function untilStopped<T>(work: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return work;
  if (signal.aborted) return Promise.reject(new Stopped());
  return new Promise<T>((resolve, reject) => {
    const stop = () => reject(new Stopped());
    signal.addEventListener('abort', stop, { once: true });
    work.then(resolve, reject).finally(() => signal.removeEventListener('abort', stop));
  });
}

const asBlobOrText = (value: DataValue): string | Blob => (value.kind === 'binary' ? new Blob([value.data as Uint8Array<ArrayBuffer>]) : value.data);

// Runs the invocations in their order. An input in "text" mode holds a DataValue, and one in
// "output" mode the id of an earlier invocation and the name of its output. When the signal
// aborts, the tool that runs ends at once and runTools throws Stopped.
export async function runTools(
  toolInvocations: ToolInvocation[],
  onToolFinished: ToolFinished = () => {},
  { signal }: { signal?: AbortSignal } = {},
): Promise<{ outputs: Outputs; errors: Messages }> {
  logger.log('[runMultipleTools] Running invocations', toolInvocations);

  const outputs: Outputs = {};
  const errors: Messages = {};
  const failed = new Map<string, string>(); // uniqueId -> tool name, for what failed or was skipped
  const exitCodes: Record<string, number> = {};

  // Each invocation gets an Aioli instance of its own, so a fresh Web Worker and
  // a fresh module: a tool runs as it would in a new process. Reusing one
  // module across the nodes that call the same tool ran main() again on the
  // state the first call left, and a build that exits its runtime cannot run
  // main() twice at all (#146). Files pass from one node to the next through
  // the outputs below, which are already held here, not through a worker's
  // file system. The downloaded runtime files are reused across invocations.
  const toolBlobs: Record<string, { scriptUrl: string; runtimeFiles: Record<string, string> }> = {};

  for (const invocation of toolInvocations) {
    if (signal?.aborted) throw new Stopped();
    // Running on the "" a failed step left behind buries the real failure under
    // the errors of the steps after it.
    const failedSource = Object.values(invocation.inputs).find(({ mode, value }) => mode === 'output' && failed.has((value as string[])[0]));
    if (failedSource) {
      const sourceName = failed.get((failedSource.value as string[])[0])!;
      failed.set(invocation.uniqueId, sourceName);
      errors[invocation.uniqueId] = [`Skipped: ${sourceName} failed`];
      onToolFinished(invocation.uniqueId, {}, errors[invocation.uniqueId]);
      continue;
    }

    toolBlobs[invocation.toolName] ??= await untilStopped(getToolBlobs(invocation.toolName), signal);
    const { scriptUrl, runtimeFiles } = toolBlobs[invocation.toolName];
    const started = startAioli([{ tool: invocation.toolName, scriptUrl, runtimeFiles, loading: 'lazy' }], { printInterleaved: false, debug: false });
    const end = () => started.worker?.terminate();
    signal?.addEventListener('abort', end, { once: true });
    const CLI = await untilStopped(started.cli, signal).catch((error: unknown) => {
      signal?.removeEventListener('abort', end);
      end();
      throw error;
    });

    try {
      // 1. Prepare the inputs
      const toolDefinition = getTool(invocation.toolName)!;
      const io = toolDefinition.io ?? { inputs: [], outputs: [] };
      // Emscripten builds argv with stringToUTF8OnStack, which reads .length:
      // a number (an untouched recipe default) silently becomes "".
      let args = invocation.toolArguments.map(String);
      const lastArgs: string[] = []; // arguments that must appear after all flagged arguments.

      for (const inputDefinition of io.inputs) {
        if (!invocation.inputs[inputDefinition.name]) continue;
        const { mode, value } = invocation.inputs[inputDefinition.name];

        let inputFileName: string | undefined;
        let stdinValue: string | undefined;

        // A sidecar is placed in the filesystem exactly like a file input, but is
        // never put on the command line. Tools locate it by name instead: htslib
        // looks for an index at <datafile>.csi, so the file has to be present
        // under that name and absent from the arguments.
        const isMountedInput = inputDefinition.mode === 'file' || inputDefinition.mode === 'sidecar';

        if (mode === 'text') {
          const given = value as DataValue;
          if (isMountedInput) {
            inputFileName = resolveInputFileName(invocation.uniqueId, inputDefinition);
            await untilStopped(CLI.mount({ name: inputFileName, data: asBlobOrText(given) }), signal);
          } else if (inputDefinition.mode === 'stdin') {
            stdinValue = given.data as string;
          }
        } else if (mode === 'output') {
          const [source, sourceOutput] = value as [string, string];
          // Named after the producing node's output, unless the input declares
          // the name the tool expects.
          inputFileName = inputDefinition.filename === undefined ? `${source}-${sourceOutput}.txt` : resolveInputFileName(invocation.uniqueId, inputDefinition);
          const sourceValue = outputs[source]?.[sourceOutput] ?? makeTextDataValue('');

          if (isMountedInput) {
            await untilStopped(CLI.mount({ name: inputFileName, data: asBlobOrText(sourceValue) }), signal);
          } else if (inputDefinition.mode === 'stdin') {
            stdinValue = sourceValue.data as string;
          }
        }

        if (inputDefinition.mode === 'file') {
          if (inputDefinition.flag) {
            args.push(inputDefinition.flag);
            args.push(inputFileName!);
          } else {
            lastArgs.push(inputFileName!);
          }
        } else if (inputDefinition.mode === 'stdin') {
          CLI.stdin = stdinValue as string;
        }
      }

      for (const outputDefinition of io.outputs) {
        if (outputDefinition.mode !== 'file' || outputDefinition.flag == undefined) continue;

        const outputTarget = outputDefinition.filename ?? `${invocation.uniqueId}-${outputDefinition.name}.txt`;

        if (outputDefinition.flag == '') {
          lastArgs.push(outputTarget);
        } else {
          args.push(outputDefinition.flag);
          args.push(outputTarget);
        }
      }

      args = [...args, ...lastArgs];

      // 2. Run the tool
      const ran = await untilStopped(CLI.exec(invocation.toolName, args), signal);
      const { stdout, stderr } = ran;
      if (typeof ran.exitCode === 'number') exitCodes[invocation.uniqueId] = ran.exitCode;
      errors[invocation.uniqueId] = [stderr];

      logger.log('[runMultipleTools]', invocation.toolName, { args, stdout, stderr });

      // 3. Save the results; the invocations that use them mount them themselves
      for (const outputDefinition of io.outputs) {
        let result: DataValue | undefined;

        if (outputDefinition.mode === 'stdout') {
          result = makeTextDataValue(stdout);
        } else if (outputDefinition.mode === 'file') {
          const fileToRead = outputDefinition.filename ?? `${invocation.uniqueId}-${outputDefinition.name}.txt`;

          result = await untilStopped(aioliReadFileHelper(CLI, fileToRead), signal);
          if (!result) {
            result = makeTextDataValue('');
            errors[invocation.uniqueId].push(`Output "${outputDefinition.name}" did not produce the expected file "${fileToRead}"`);
          }
        }

        outputs[invocation.uniqueId] ??= {};
        outputs[invocation.uniqueId][outputDefinition.name] = result!;
      }
    } finally {
      signal?.removeEventListener('abort', end);
      // The worker holds the module and its heap; nothing reads it after this. A stopped worker
      // is already ended, and would never answer a request to close.
      if (signal?.aborted) end();
      else {
        try {
          await CLI.close();
        } catch (err) {
          logger.warn('[runMultipleTools] Failed to close the Aioli worker', err);
        }
      }
    }

    // The same rule as the canvas, so that the steps after one that failed are skipped.
    if (stepRun(outputs[invocation.uniqueId], errors[invocation.uniqueId], exitCodes[invocation.uniqueId]).failed) {
      failed.set(invocation.uniqueId, invocation.toolName);
    }

    // call the callback function after invocation is done
    onToolFinished(invocation.uniqueId, outputs[invocation.uniqueId], errors[invocation.uniqueId], exitCodes[invocation.uniqueId]);
  }

  logger.log('[runMultipleTools] Results', outputs, errors);

  return { outputs, errors };
}
