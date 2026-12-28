import { parseTar, type ParsedTarFileItem } from 'nanotar';
import type { ListedNode } from './decisions';
import { sha256, verifyNode } from './signed';

// One node's result for a run, as the coordinator keeps it: the statement the node signed, and the
// age ciphertext in base64 when it left.
export type Subject = { name: string; digest: Record<string, string> };
export type Withheld = 'output_rules' | 'manager' | 'airlock' | 'keys_not_listed' | 'unreadable';
export type Partial = {
  node: string;
  attempt: number;
  ciphertext?: string | null;
  signature: string;
  statement: {
    _type: string;
    predicateType: string;
    subject: Subject[];
    predicate: {
      request_id: string;
      study_digest: string;
      workflow_digest: string;
      node: string;
      decision: 'released' | 'withheld';
      ciphertext_digest?: string | null;
      withheld_because?: Withheld | null;
    };
  };
};
// The run a result has to be from.
export type RunOf = { request_id: string; study_digest: string; workflow_digest: string };
export type File = { name: string; bytes: Uint8Array };
export type Checked = { files: File[] } | { problem: string } | { withheld: Withheld | null };

export const PAST_DATE = 'The list of nodes is past its date, so this result can’t be checked. It was not opened.';
export const gone = (node: string) => `${node} is no longer in the list of nodes, so this result can’t be checked. It was not opened.`;
export const notFrom = (node: string) => `This result is not from ${node}. It was not opened.`;
export const CHANGED = 'This result changed on the way. It was not opened.';
export const LOCKED = 'This result is locked to other keys. If you made new keys since you ran it, it does not open any more.';
export const NO_KEYS = 'There are no keys in this browser, so this result does not open here yet. Bring the copy of your keys.';

// What a node signs for a result. It signs other things with the same key, and none of them is one.
const STATEMENT = 'https://in-toto.io/Statement/v1';
const RESULT = 'https://biochef.app/partial/v1';

// Lets the page draw between the pieces of a large result.
const breathe = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
const PIECE = 1 << 20;

// Base64 to bytes, a megabyte at a time.
export async function fromBase64InPieces(text: string): Promise<Uint8Array> {
  const plain = text.replace(/-/g, '+').replace(/_/g, '/').replace(/\s/g, '');
  const padded = plain + '='.repeat(-plain.length & 3);
  const out = new Uint8Array((padded.length / 4) * 3 - (padded.endsWith('==') ? 2 : padded.endsWith('=') ? 1 : 0));
  let at = 0;
  for (let start = 0; start < padded.length; start += PIECE * 4) {
    const binary = atob(padded.slice(start, start + PIECE * 4));
    for (let i = 0; i < binary.length; i++) out[at++] = binary.charCodeAt(i);
    if (start + PIECE * 4 < padded.length) await breathe();
  }
  return out;
}

// A name a node may give a file: no folders, and nothing that climbs out of one.
const safeName = (name: string) => name.length > 0 && !name.includes('/') && !name.includes('\\') && !name.split(/[/\\]/).includes('..') && name !== '.' && name !== '..';

// In this order, stopping at the first that fails, and nothing of the data before the last passes:
// the node's signature, that it is about this run, the ciphertext's digest, the key of this browser,
// and the files of the tar against the statement. `open` is age with the key of this browser.
export async function checkPartial(partial: Partial, run: RunOf, list: { nodes: ListedNode[]; expired: boolean }, open: (ciphertext: Uint8Array) => Promise<Uint8Array>): Promise<Checked> {
  if (list.expired) return { problem: PAST_DATE };
  const listed = list.nodes.find((n) => n.node === partial.node);
  if (!listed) return { problem: gone(partial.node) };
  const { statement, signature } = partial;
  if (!(await verifyNode(listed.signing_key, statement, signature))) return { problem: notFrom(partial.node) };
  if (statement._type !== STATEMENT || statement.predicateType !== RESULT) return { problem: notFrom(partial.node) };
  const p = statement.predicate;
  if (p.node !== partial.node || p.request_id !== run.request_id || p.study_digest !== run.study_digest || p.workflow_digest !== run.workflow_digest) return { problem: notFrom(partial.node) };
  if (p.decision === 'withheld') return { withheld: p.withheld_because ?? null };
  if (!partial.ciphertext || !p.ciphertext_digest) return { problem: CHANGED };
  const ciphertext = await fromBase64InPieces(partial.ciphertext);
  if ((await sha256(ciphertext as Uint8Array<ArrayBuffer>)) !== p.ciphertext_digest) return { problem: CHANGED };
  let plain: Uint8Array;
  try {
    plain = await open(ciphertext);
  } catch {
    return { problem: LOCKED };
  }
  // nanotar reads the buffer from its start, so it gets bytes of their own.
  let items: ParsedTarFileItem[];
  try {
    items = parseTar<never, { metaOnly: false }>(plain.byteOffset === 0 && plain.byteLength === plain.buffer.byteLength ? plain : plain.slice());
  } catch {
    return { problem: CHANGED };
  }
  const files = items.filter((item) => item.type === 'file');
  if (files.length !== items.length || files.some((f) => !safeName(f.name))) return { problem: CHANGED };
  const named = new Map(statement.subject.map((s) => [s.name, s.digest.sha256 as string | undefined]));
  if (files.length !== named.size || new Set(files.map((f) => f.name)).size !== files.length) return { problem: CHANGED };
  for (const file of files) {
    const want = named.get(file.name);
    const bytes = file.data ?? new Uint8Array();
    if (!want || (await sha256(bytes.slice() as Uint8Array<ArrayBuffer>)) !== `sha256:${want}`) return { problem: CHANGED };
  }
  return { files: files.map((f) => ({ name: f.name, bytes: f.data ?? new Uint8Array() })) };
}

// Why a node held a result back, and what the person can do. `write` says the button is the one
// that copies what happened for the node's manager.
export function withheldWords(because: Withheld | null, node: string): { text: string; todo: string; action: 'change' | 'write' | 'ask' | 'again' } {
  switch (because) {
    case 'output_rules': return { text: "Nothing in it follows the study's rules on what may leave.", todo: 'Change the workflow, so it gives counts or summaries', action: 'change' };
    case 'manager': return { text: "The node's manager did not let it leave.", todo: 'Write to the manager', action: 'write' };
    case 'airlock': return { text: "The node's output check did not let it leave.", todo: 'Write to the manager', action: 'write' };
    case 'keys_not_listed': return { text: 'The study no longer has the keys you ran it with.', todo: 'Ask who created the study', action: 'ask' };
    case 'unreadable': return { text: 'A file changed before it could leave.', todo: 'Run it again', action: 'again' };
    default: return { text: `${node} did not say why.`, todo: 'Write to the manager', action: 'write' };
  }
}
