import { idToken, NeedsLogin } from './login/login';

export { NeedsLogin };

// What went wrong, in a phrase for the person. The detail is for the console.
export class ApiError extends Error {
  constructor(message: string, readonly status?: number, readonly detail?: unknown) {
    super(message);
  }
}

// Whoever calls says what was not there.
export class NotFound extends ApiError {}

// The service would refuse the same body again. One that is busy, or did not answer, may take it later.
export const refused = (error: unknown): error is ApiError =>
  error instanceof ApiError && error.status !== undefined && error.status >= 400 && error.status < 500 && error.status !== 408 && error.status !== 429;

// The services explain these in words.
const EXPLAINED = new Set([403, 409, 413, 422, 429]);

export const timing = { timeoutMs: 30_000, retryMs: 1_000 };
const RETRIES = 2;

// The studies registry sends {detail}, the coordinator a problem with title and detail.
async function serviceText(response: Response): Promise<{ text?: string; body: unknown }> {
  const raw = await response.text().catch(() => '');
  let body: unknown = raw;
  try {
    body = JSON.parse(raw);
  } catch {
    return { text: raw.trim() || undefined, body };
  }
  const detail = (body as { detail?: unknown })?.detail;
  return { text: typeof detail === 'string' ? detail : undefined, body };
}

// "the study has ended" becomes "The study has ended."
function sentence(text: string): string {
  const trimmed = text.trim();
  return trimmed[0].toUpperCase() + trimmed.slice(1) + (/[.!?]$/.test(trimmed) ? '' : '.');
}

function retryAfter(response: Response): string {
  const value = response.headers.get('Retry-After');
  if (!value) return 'Try again in a moment.';
  const seconds = Number(value);
  const at = Number.isFinite(seconds) ? new Date(Date.now() + seconds * 1000) : new Date(value);
  if (Number.isNaN(at.getTime())) return 'Try again in a moment.';
  return `Try again after ${at.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}.`;
}

async function failure(service: string, response: Response): Promise<ApiError | NeedsLogin> {
  const { text, body } = await serviceText(response);
  const { status } = response;
  if (status === 401) return new NeedsLogin();
  if (status === 404) return new NotFound(`${service} does not have it.`, status, body);
  if (status === 503) return new ApiError(`${service} is not answering. ${retryAfter(response)}`, status, body);
  if (EXPLAINED.has(status) && text) return new ApiError(sentence(text), status, body);
  return new ApiError(`${service} answered ${status}.`, status, body);
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function once(request: Request): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timing.timeoutMs);
  try {
    return await fetch(request, { signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

// Every call to the studies registry and the coordinator goes through here, with the ID token.
// Only a GET is tried again: a POST that failed may still have been done.
export async function send(service: string, input: Request): Promise<Response> {
  const token = idToken();
  const tries = input.method === 'GET' ? RETRIES + 1 : 1;
  let last: ApiError | NeedsLogin | undefined;
  for (let attempt = 0; attempt < tries; attempt++) {
    if (attempt > 0) await wait(timing.retryMs * attempt);
    const request = input.clone();
    request.headers.set('Authorization', `Bearer ${token}`);
    let response: Response;
    try {
      response = await once(request);
    } catch (cause) {
      console.warn(`${service}: ${request.method} ${request.url}`, cause);
      last = new ApiError(navigator.onLine === false ? 'You are offline.' : `${service} is not answering.`, undefined, cause);
      continue;
    }
    if (response.ok) return response;
    last = await failure(service, response);
    console.warn(`${service}: ${request.method} ${request.url} answered ${response.status}`, last instanceof ApiError ? last.detail : '');
    if (response.status < 500) break;
  }
  throw last!;
}

export async function sendJson<T>(service: string, url: string, method = 'GET', body?: unknown): Promise<T> {
  const init: RequestInit = { method, headers: { Accept: 'application/json' } };
  if (body !== undefined) {
    init.body = JSON.stringify(body);
    (init.headers as Record<string, string>)['Content-Type'] = 'application/json';
  }
  const response = await send(service, new Request(url, init));
  if (response.status === 204) return undefined as T;
  return (await response.json()) as T;
}
