// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, NeedsLogin, NotFound, send, sendJson, timing } from './http';

const SERVICE = 'The studies registry';
const URL_ = 'https://studies.example.org/api/v1/studies';
const fetchMock = vi.fn<(request: Request, init?: RequestInit) => Promise<Response>>();

function signIn(expiresIn = 3_600_000) {
  sessionStorage.setItem('biochef.login.session', JSON.stringify({
    person: { issuer: 'https://login.example.org/', sub: 'a' }, idToken: 'id-token', expiresAt: Date.now() + expiresIn,
  }));
}

const answer = (status: number, body: unknown = '', headers: Record<string, string> = {}) =>
  new Response(typeof body === 'string' ? body : JSON.stringify(body), { status, headers });

beforeEach(() => {
  timing.retryMs = 0;
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  signIn();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
  sessionStorage.clear();
});

describe('send', () => {
  it('puts the ID token on the request', async () => {
    fetchMock.mockResolvedValue(answer(200, []));
    await sendJson(SERVICE, URL_);
    expect(fetchMock.mock.calls[0][0].headers.get('Authorization')).toBe('Bearer id-token');
  });

  it('asks to sign in on a 401, and when the token is over', async () => {
    fetchMock.mockResolvedValue(answer(401));
    await expect(sendJson(SERVICE, URL_)).rejects.toBeInstanceOf(NeedsLogin);
    signIn(-1);
    fetchMock.mockClear();
    await expect(sendJson(SERVICE, URL_)).rejects.toBeInstanceOf(NeedsLogin);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('says a 404 is not there', async () => {
    fetchMock.mockResolvedValue(answer(404, { detail: 'no such study' }));
    await expect(sendJson(SERVICE, URL_)).rejects.toBeInstanceOf(NotFound);
  });

  it.each([403, 409, 413, 422, 429])('gives the phrase of the service on a %i, as a sentence', async (status) => {
    for (const detail of ['the study has ended', ' The study has ended. ']) {
      fetchMock.mockResolvedValue(answer(status, { detail }));
      const error = (await sendJson(SERVICE, URL_, 'POST', {}).catch((e: unknown) => e)) as Error;
      expect(error.message).toBe('The study has ended.');
    }
  });

  it('gives the phrase of a problem from the coordinator', async () => {
    fetchMock.mockResolvedValue(answer(409, { title: 'Conflict', status: 409, detail: 'another job has this request_id' }, { 'Content-Type': 'application/problem+json' }));
    await expect(sendJson('The coordinator', URL_, 'POST', {})).rejects.toThrow('Another job has this request_id.');
  });

  it('does not show a 422 whose detail is a list, and says who answered', async () => {
    fetchMock.mockResolvedValue(answer(422, { detail: [{ loc: ['body'], msg: 'field required' }] }));
    const error = await sendJson(SERVICE, URL_, 'POST', {}).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).message).toBe('The studies registry answered 422.');
    expect((error as ApiError).detail).toEqual({ detail: [{ loc: ['body'], msg: 'field required' }] });
  });

  it('says when a 503 can be tried again', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 11, 27, 10, 0, 0));
    fetchMock.mockResolvedValue(answer(503, '', { 'Retry-After': '120' }));
    const error = (await sendJson(SERVICE, URL_, 'POST', {}).catch((e: unknown) => e)) as Error;
    expect(error.message).toMatch(/^The studies registry is not answering\. Try again after 10.02/);
  });

  it('says the person is offline, or that the service is not answering', async () => {
    fetchMock.mockRejectedValue(new TypeError('Failed to fetch'));
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    await expect(sendJson(SERVICE, URL_, 'POST', {})).rejects.toThrow('You are offline.');
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);
    await expect(sendJson(SERVICE, URL_, 'POST', {})).rejects.toThrow('The studies registry is not answering.');
  });

  it('gives up after 30 seconds', async () => {
    timing.timeoutMs = 5;
    fetchMock.mockImplementation((_request, init) => new Promise((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
    }));
    await expect(sendJson(SERVICE, URL_, 'POST', {})).rejects.toThrow('The studies registry is not answering.');
    timing.timeoutMs = 30_000;
  });

  it('tries a GET twice more, and then a GET that works', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('x')).mockResolvedValueOnce(answer(503)).mockResolvedValueOnce(answer(200, [1]));
    expect(await sendJson(SERVICE, URL_)).toEqual([1]);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('stops after three tries of a GET', async () => {
    fetchMock.mockResolvedValue(answer(503));
    await expect(sendJson(SERVICE, URL_)).rejects.toThrow('not answering');
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('never tries a POST again', async () => {
    fetchMock.mockRejectedValue(new TypeError('x'));
    await expect(sendJson(SERVICE, URL_, 'POST', {})).rejects.toThrow();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    fetchMock.mockReset().mockResolvedValue(answer(503));
    await expect(send(SERVICE, new Request(URL_, { method: 'POST', body: '{}' }))).rejects.toThrow();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('does not try a GET again after a 4xx', async () => {
    fetchMock.mockResolvedValue(answer(404));
    await expect(sendJson(SERVICE, URL_)).rejects.toBeInstanceOf(NotFound);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
