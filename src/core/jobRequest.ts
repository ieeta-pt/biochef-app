import { sha256 } from './signed';

// The request for one node of a run, as the member signs it, and the payload sealed beside it.
export type JobRequest = {
  request_id: string;
  study_id: string;
  study_version: number;
  study_digest: string;
  workflow_digest: string;
  member: string;
  node: string;
  datasets: string[];
  not_after: string;
  payload_digest: string;
  token_digest?: string;
};

export type Mode = 'none' | 'request' | 'own';

// The coordinator takes ids of these characters, and the same one goes to every node of a run.
const ID_CHARACTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-';
export function requestId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(22));
  // 64 characters, so each byte keeps its lower six bits and every character is as likely.
  return [...bytes].map((b) => ID_CHARACTERS[b & 63]).join('');
}

// The payload is what the node opens: the workflow, and the dataset of each input.
export const payloadOf = (workflow: unknown, inputs: Record<string, string>) =>
  JSON.stringify({ workflow, inputs: Object.fromEntries(Object.entries(inputs).map(([input, dataset]) => [input, { dataset }])) });

// The coordinator takes a payload of up to this many base64 characters.
export const MAX_PAYLOAD = 1_048_576;
export const base64Length = (bytes: number) => 4 * Math.ceil(bytes / 3);

// Said before anything is signed, with how much it has over.
export function tooLarge(node: string, ciphertextBytes: number): string | null {
  const over = base64Length(ciphertextBytes) - MAX_PAYLOAD;
  if (over <= 0) return null;
  const kb = Math.max(1, Math.ceil(over / 1024));
  return `The workflow for ${node} is ${kb.toLocaleString('en-US')} KB more than a node takes, so nothing was sent. Make its longest parameters shorter.`;
}

const THREE_DAYS = 3 * 24 * 3600_000;
const iso = (ms: number) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z');

// How long the request waits for a node. With a token it lasts as long as the token, except on a node
// in `own` that already took a run of this person with this version, which has its own. Never after
// the study ends.
export function notAfter({ mode, tokenEnds, tookOneBefore = false, endsAt, now }: { mode: Mode; tokenEnds?: number; tookOneBefore?: boolean; endsAt: string; now: number }): string {
  const long = mode === 'none' || (mode === 'own' && tookOneBefore) || tokenEnds === undefined;
  return iso(Math.min(long ? now + THREE_DAYS : tokenEnds, Date.parse(endsAt)));
}

export async function jobRequest(fields: Omit<JobRequest, 'payload_digest' | 'token_digest'>, payload: string, sealedToken?: Uint8Array): Promise<JobRequest> {
  const request: JobRequest = { ...fields, payload_digest: await sha256(new TextEncoder().encode(payload)) };
  if (sealedToken) request.token_digest = await sha256(sealedToken as BufferSource);
  return request;
}

// "silo-a and silo-b", for after it is sent.
export const sentText = (nodes: string[]) => `Sent to ${nodes.length > 1 ? `${nodes.slice(0, -1).join(', ')} and ${nodes[nodes.length - 1]}` : nodes[0]}.`;
