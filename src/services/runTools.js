import Aioli from "@biowasm/aioli";
import logger from "../utils/logger";
import { detectIsBinaryFile } from "../utils/detectDataType";
import { makeBinaryDataValue, makeTextDataValue } from '../utils/dataValue'
import { verifySha256Digest } from "./registry/artifactIntegrity";
import { getTool, registry } from "./registry/catalog";
import { authorizationHeaders, getAuthorizationAndBaseUrl } from "./registry/client";

const blobMap = new Map();

async function generateBlob(url, type, authorization, expectedDigest) {
  const cacheKey = `${url}|${expectedDigest}`;
  if (blobMap.has(cacheKey)) return blobMap.get(cacheKey);

  try {
    const res = await fetch(url, {
      headers: {
        Accept: type,
        ...authorizationHeaders(authorization),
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
    console.error("Failed to load authenticated blob:", err);
    throw err;
  }
}

async function getToolBlobs(toolName) {
  const toolConfig = getTool(toolName)

  const { authorization, base_url } = await getAuthorizationAndBaseUrl(registry, toolConfig.repo);

  const wasmUrl = `${base_url}/${toolConfig.repo}/blobs/${toolConfig.runtime.wasm.wasm_digest}`
  const jsUrl = `${base_url}/${toolConfig.repo}/blobs/${toolConfig.runtime.wasm.js_digest}`
  const wasmBlob = await generateBlob(wasmUrl, "application/wasm", authorization, toolConfig.runtime.wasm.wasm_digest)
  const jsBlob = await generateBlob(jsUrl, "application/javascript", authorization, toolConfig.runtime.wasm.js_digest)
  const runtimeFiles = { [`${toolConfig.bin}.wasm`]: wasmBlob };

  const dataDigest = toolConfig.runtime.wasm.data_digest;
  if (dataDigest !== undefined) {
    const dataUrl = `${base_url}/${toolConfig.repo}/blobs/${dataDigest}`;
    runtimeFiles[`${toolConfig.bin}.data`] = await generateBlob(dataUrl, "application/octet-stream", authorization, dataDigest);
  }

  return { scriptUrl: jsBlob, runtimeFiles };
}

// aioli mounts every file flat into the shared data directory and symlinks it
// from the working directory, so a mount name must be a single path component.
// A name containing a separator makes the symlink step throw ENOENT and takes
// down the whole worker.
function isSafeMountName(name) {
  if (typeof name !== "string") return false
  if (name.length === 0 || name.length > 255) return false
  if (name.includes("/") || name.includes("\\") || name.includes("\0")) return false
  if (name === "." || name === "..") return false

  return true
}

// Resolve the name an input file is mounted under.
//
// Recipes may set io.inputs[].filename when a tool dispatches on the file
// extension, or needs to locate a sibling file by name. The declared name is
// appended to the per-invocation prefix rather than replacing it, so the
// extension and any sibling relationship survive while names stay unique
// between nodes. Inputs that declare nothing keep the previous name.
export function resolveInputFileName(uniqueId, inputDefinition) {
  const fallback = `input-${uniqueId}-${inputDefinition.name}.txt`
  const declared = inputDefinition.filename

  if (declared === undefined) return fallback

  if (!isSafeMountName(declared)) {
    logger.warn(`[resolveInputFileName] Ignoring unusable filename "${declared}" on input "${inputDefinition.name}"`)
    return fallback
  }

  return `input-${uniqueId}-${declared}`
}

async function aioliReadFileHelper(CLI, fileName) {
  const stat = await CLI.ls(fileName)

  if (!stat) {
    logger.warn(`[aioliReadFileHelper] File ${fileName} does not exist`)
    return
  }

  const buffer = await CLI.read({ path: fileName, length: stat.size })

  if (detectIsBinaryFile(buffer)) {
    return makeBinaryDataValue(buffer);
  }
  else {
    const text = new TextDecoder("utf-8").decode(buffer);
    return makeTextDataValue(text)
  }
}

/*
ToolInvocation = {
  toolName: string
  // Name of the tool to execute

  uniqueId: string
  // Unique identifier for this execution
  
  toolArguments: string[]
  // CLI arguments passed directly to the tool

  inputs: {
    [inputName]: {
      mode: "text" | "output"
      // "text"
      //   Direct literal DataValue provided as input
      //   value is a DataValue:
      //   {
      //     kind: "text" | "binary" | "reference",
      //     data: any
      //   }

      // "output"
      //   Input comes from a previous tool invocation output
      //   value is a tuple:
      //   [sourceToolUniqueId, sourceOutputName]

      value: DataValue | [string, string]
    }
  }
}
*/
export async function runTools(
  toolInvocations,
  onToolFinished = () => { },
) {
  logger.log("[runMultipleTools] Running invocations", toolInvocations);

  let outputs = {}
  let errors = {}
  const failed = new Map() // uniqueId -> tool name, for what failed or was skipped

  // Each invocation gets an Aioli instance of its own, so a fresh Web Worker and
  // a fresh module: a tool runs as it would in a new process. Reusing one
  // module across the nodes that call the same tool ran main() again on the
  // state the first call left, and a build that exits its runtime cannot run
  // main() twice at all (#146). Files pass from one node to the next through
  // the outputs below, which are already held here, not through a worker's
  // file system. The downloaded runtime files are reused across invocations.
  const toolBlobs = {}

  for (const invocation of toolInvocations) {
    // Running on the "" a failed step left behind buries the real failure under
    // the errors of the steps after it.
    const failedSource = Object.values(invocation.inputs)
      .find(({ mode, value }) => mode === "output" && failed.has(value[0]))
    if (failedSource) {
      const sourceName = failed.get(failedSource.value[0])
      failed.set(invocation.uniqueId, sourceName)
      errors[invocation.uniqueId] = [`Skipped: ${sourceName} failed`]
      onToolFinished(invocation.uniqueId, {}, errors[invocation.uniqueId])
      continue
    }

    toolBlobs[invocation.toolName] ??= await getToolBlobs(invocation.toolName)
    const { scriptUrl, runtimeFiles } = toolBlobs[invocation.toolName]
    const CLI = await new Aioli([{
      tool: invocation.toolName,
      scriptUrl,
      runtimeFiles,
      loading: "lazy",
    }], {
      printInterleaved: false,
      debug: false,
    });

    try {
      // 1. Prepare the inputs
      const toolDefinition = getTool(invocation.toolName)
      // Emscripten builds argv with stringToUTF8OnStack, which reads .length:
      // a number (an untouched recipe default) silently becomes "".
      let args = invocation.toolArguments.map(String)
      let lastArgs = [] // arguments that must appear after all flagged arguments.

      for (const inputDefinition of toolDefinition.io.inputs) {
        if (!invocation.inputs[inputDefinition.name]) continue
        const { mode, value } = invocation.inputs[inputDefinition.name];

        let inputFileName = undefined
        let stdinValue = undefined

        // A sidecar is placed in the filesystem exactly like a file input, but is
        // never put on the command line. Tools locate it by name instead: htslib
        // looks for an index at <datafile>.csi, so the file has to be present
        // under that name and absent from the arguments.
        const isMountedInput = inputDefinition.mode === "file" || inputDefinition.mode === "sidecar"

        if (mode === "text") {
          if (isMountedInput) {
            inputFileName = resolveInputFileName(invocation.uniqueId, inputDefinition)
            const fileContent = value.kind === "binary" ? new Blob([value.data]) : value.data;
            await CLI.mount({ name: inputFileName, data: fileContent })
          }
          else if (inputDefinition.mode === "stdin") {
            stdinValue = value.data
          }
        }
        else if (mode === "output") {
          const [source, sourceOutput] = value
          // Named after the producing node's output, unless the input declares
          // the name the tool expects.
          inputFileName = inputDefinition.filename === undefined
            ? `${source}-${sourceOutput}.txt`
            : resolveInputFileName(invocation.uniqueId, inputDefinition)
          const sourceValue = outputs[source]?.[sourceOutput] ?? makeTextDataValue("")

          if (isMountedInput) {
            const fileContent = sourceValue.kind === "binary" ? new Blob([sourceValue.data]) : sourceValue.data;
            await CLI.mount({ name: inputFileName, data: fileContent })
          }
          else if (inputDefinition.mode === "stdin") {
            stdinValue = sourceValue.data
          }
        }

        if (inputDefinition.mode === "file") {
          if (inputDefinition.flag) {
            args.push(inputDefinition.flag)
            args.push(inputFileName)
          }
          else {
            lastArgs.push(inputFileName)
          }
        }
        else if (inputDefinition.mode === "stdin") {
          CLI.stdin = stdinValue
        }
      };

      for (const outputDefinition of toolDefinition.io.outputs) {
        if (outputDefinition.mode !== "file" || outputDefinition.flag == undefined) continue

        const outputTarget = outputDefinition.filename ?? `${invocation.uniqueId}-${outputDefinition.name}.txt`

        if (outputDefinition.flag == "") {
          lastArgs.push(outputTarget)
        }
        else {
          args.push(outputDefinition.flag)
          args.push(outputTarget)
        }
      }
    
      args = [...args, ...lastArgs]

      // 2. Run the tool
      const { stdout, stderr } = await CLI.exec(invocation.toolName, args)
      errors[invocation.uniqueId] = [stderr]

      logger.log("[runMultipleTools]", invocation.toolName, {
        args,
        stdout,
        stderr,
      });
    
      // Artificial delay for testing purposes
      // const delay = 1000;
      // await new Promise(resolve => setTimeout(resolve, delay));

      // 3. Save the results; the invocations that use them mount them themselves
      for (const outputDefinition of toolDefinition.io.outputs) {
        let result

        if (outputDefinition.mode === "stdout") {
          result = makeTextDataValue(stdout)
        }
        else if (outputDefinition.mode === "file") {
          const fileToRead = outputDefinition.filename ?? `${invocation.uniqueId}-${outputDefinition.name}.txt`

          result = await aioliReadFileHelper(CLI, fileToRead)
          if (!result) {
            // TODO maybe have a proper way to handle this
            result = makeTextDataValue("")
            errors[invocation.uniqueId].push(`Output "${outputDefinition.name}" did not produce the expected file "${fileToRead}"`)
          }
        }

        outputs[invocation.uniqueId] ??= {};
        outputs[invocation.uniqueId][outputDefinition.name] = result;
      }

    } finally {
      // The worker holds the module and its heap; nothing reads it after this.
      try {
        await CLI.close()
      } catch (err) {
        logger.warn("[runMultipleTools] Failed to close the Aioli worker", err)
      }
    }

    const hasOutput = Object.values(outputs[invocation.uniqueId] ?? {}).some(
      value => value !== undefined && value !== null && value.data !== ''
    )
    if (errors[invocation.uniqueId].join("") && !hasOutput) {
      failed.set(invocation.uniqueId, invocation.toolName)
    }

    // call the callback function after invocation is done
    onToolFinished(invocation.uniqueId, outputs[invocation.uniqueId], errors[invocation.uniqueId])
  }

  logger.log("[runMultipleTools] Results", outputs, errors);

  return { "outputs": outputs, "errors": errors }
}
