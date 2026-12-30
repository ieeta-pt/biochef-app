import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ToolInvocation } from '../core/workflow/invocations';

// Each tool reads stdin and writes stdout. What exec does is set by each test.
const exec = vi.hoisted(() => ({ current: (_tool: string, _stdin: string): Promise<{ stdout: string; stderr: string; exitCode?: number }> => Promise.resolve({ stdout: '', stderr: '' }) }));
const workers = vi.hoisted(() => [] as { terminated: boolean; closed: boolean }[]);

vi.mock('@biowasm/aioli', () => ({
  // Like aioli, the constructor creates its worker before it returns a promise of the client.
  default: function FakeAioli() {
    const worker = new globalThis.Worker('blob:tool') as unknown as { terminated: boolean; closed: boolean };
    const cli = {
      stdin: '',
      mount: async () => [],
      exec: (tool: string) => exec.current(tool, cli.stdin),
      ls: async () => false,
      read: async () => new Uint8Array(),
      close: async () => {
        worker.closed = true;
      },
    };
    return Promise.resolve(cli);
  },
}));
vi.mock('./registry/catalog', () => ({
  registry: {},
  getTool: (name: string) => ({
    name,
    repo: `tools/${name}`,
    bin: name,
    runtime: { modes: ['wasm'], wasm: { wasm_digest: 'sha256:a', js_digest: 'sha256:b' } },
    io: { inputs: [{ name: 'in', types: ['TEXT'], mode: 'stdin' }], outputs: [{ name: 'out', types: ['TEXT'], mode: 'stdout' }] },
  }),
}));
vi.mock('./registry/client', () => ({ getAuthorizationAndBaseUrl: async () => ({ authorization: null, base_url: 'https://registry.test' }), authorizationHeaders: () => ({}) }));
vi.mock('./registry/artifactIntegrity', () => ({ verifySha256Digest: async () => undefined }));

const { runTools, Stopped } = await import('./browserRuntime');

class FakeWorker {
  terminated = false;
  closed = false;
  constructor() {
    workers.push(this);
  }
  terminate() {
    this.terminated = true;
  }
}

const text = (data: string) => ({ kind: 'text' as const, data });
const step = (id: string, tool: string, input: ToolInvocation['inputs'][string]): ToolInvocation => ({ toolName: tool, uniqueId: id, toolArguments: [], inputs: { in: input } });
// Three steps one after the other: a, then b on what a gave, then c on what b gave.
const chain = (): ToolInvocation[] => [
  step('a', 'First', { mode: 'text', value: text('x') }),
  step('b', 'Second', { mode: 'output', value: ['a', 'out'] }),
  step('c', 'Third', { mode: 'output', value: ['b', 'out'] }),
];

const RealWorker = globalThis.Worker;
beforeEach(() => {
  workers.length = 0;
  globalThis.Worker = FakeWorker as unknown as typeof Worker;
  vi.stubGlobal('fetch', async () => ({ ok: true, arrayBuffer: async () => new ArrayBuffer(1) }));
  URL.createObjectURL = () => 'blob:runtime';
  exec.current = async (tool, stdin) => ({ stdout: `${stdin}>${tool}`, stderr: '' });
});
afterEach(() => {
  globalThis.Worker = RealWorker;
  vi.unstubAllGlobals();
});

describe('runTools', () => {
  it('runs each step in a worker of its own, and closes it', async () => {
    const { outputs } = await runTools(chain());
    expect(outputs.c.out).toEqual(text('x>First>Second>Third'));
    expect(workers).toHaveLength(3);
    expect(workers.every((worker) => worker.closed && !worker.terminated)).toBe(true);
    expect(globalThis.Worker).toBe(FakeWorker);
  });

  it('does not run a step after one that failed, and says why', async () => {
    exec.current = async (tool, stdin) => (tool === 'First' ? { stdout: '', stderr: 'no such file' } : { stdout: `${stdin}>${tool}`, stderr: '' });
    const finished: [string, string[]][] = [];
    const { errors } = await runTools(chain(), (id, _outputs, messages) => finished.push([id, messages]));
    expect(errors.b).toEqual(['Skipped: First failed']);
    expect(errors.c).toEqual(['Skipped: First failed']);
    expect(finished.map(([id]) => id)).toEqual(['a', 'b', 'c']);
    expect(workers).toHaveLength(1);
  });

  it('runs the steps after one that ended with 0 and gave nothing but what it wrote, and passes the code on', async () => {
    exec.current = async (tool, stdin) => (tool === 'First' ? { stdout: '', stderr: '0 98', exitCode: 0 } : { stdout: `${stdin}>${tool}`, stderr: '', exitCode: 0 });
    const codes: [string, number | undefined][] = [];
    const { errors } = await runTools(chain(), (id, _outputs, _messages, exitCode) => codes.push([id, exitCode]));
    expect(errors.b).toEqual(['']);
    expect(codes).toEqual([['a', 0], ['b', 0], ['c', 0]]);
    expect(workers).toHaveLength(3);
  });

  it('skips the steps after one that ended with 1 and gave nothing but what it wrote', async () => {
    exec.current = async (tool, stdin) => (tool === 'First' ? { stdout: '', stderr: 'no such file', exitCode: 1 } : { stdout: `${stdin}>${tool}`, stderr: '' });
    const { errors } = await runTools(chain());
    expect(errors.b).toEqual(['Skipped: First failed']);
  });

  it('stops the step that runs at once, keeps what finished, and runs again after', async () => {
    exec.current = (tool, stdin) => (tool === 'Second' ? new Promise(() => {}) : Promise.resolve({ stdout: `${stdin}>${tool}`, stderr: '' }));
    const controller = new AbortController();
    const finished: string[] = [];
    const run = runTools(chain(), (id) => {
      finished.push(id);
      if (id === 'a') setTimeout(() => controller.abort(), 5);
    }, { signal: controller.signal });

    const started = performance.now();
    await expect(run).rejects.toBeInstanceOf(Stopped);
    expect(performance.now() - started).toBeLessThan(1000);
    expect(finished).toEqual(['a']);
    expect(workers).toHaveLength(2);
    expect(workers[1].terminated).toBe(true);
    expect(workers[1].closed).toBe(false);
    expect(globalThis.Worker).toBe(FakeWorker);

    exec.current = async (tool, stdin) => ({ stdout: `${stdin}>${tool}`, stderr: '' });
    const again = await runTools(chain(), () => {}, { signal: new AbortController().signal });
    expect(again.outputs.c.out).toEqual(text('x>First>Second>Third'));
  });

  it('starts nothing when it is stopped before it begins', async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(runTools(chain(), () => {}, { signal: controller.signal })).rejects.toBeInstanceOf(Stopped);
    expect(workers).toHaveLength(0);
  });

  it('starts no worker for the next step once it is stopped, even when its tool is already loaded', async () => {
    const controller = new AbortController();
    const same = [step('a', 'First', { mode: 'text', value: text('x') }), step('b', 'First', { mode: 'output', value: ['a', 'out'] })];
    await expect(runTools(same, () => controller.abort(), { signal: controller.signal })).rejects.toBeInstanceOf(Stopped);
    expect(workers).toHaveLength(1);
  });
});
