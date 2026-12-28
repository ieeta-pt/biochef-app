import { beforeEach, describe, expect, it, vi } from 'vitest';

const http = vi.hoisted(() => ({ asked: [] as [string, string][], fail: false }));
vi.mock('../studiesConfig', () => ({ studiesSettings: () => ({ studiesUrl: 'https://studies.test' }) }));
vi.mock('../http', () => ({
  sendJson: async (_service: string, url: string, method: string) => {
    http.asked.push([method, url]);
    if (http.fail) throw new Error('500');
    return {};
  },
}));
const { studies } = await import('.');
const { onReadAgain } = await import('../studiesFeed');

beforeEach(() => Object.assign(http, { asked: [], fail: false }));

describe('the studies registry', () => {
  it('says that something changed after each thing it changes, and not after a read or a refusal', async () => {
    const told = vi.fn();
    const stop = onReadAgain(told);
    await studies.list();
    await studies.view('sha256:s');
    expect(told).not.toHaveBeenCalled();
    await studies.acceptJoinRequest('sha256:s', 'sha256:j');
    await studies.cancelInvitation('sha256:s', 'i1');
    expect(told).toHaveBeenCalledTimes(2);
    http.fail = true;
    await expect(studies.leave('sha256:s')).rejects.toThrow('500');
    expect(told).toHaveBeenCalledTimes(2);
    expect(http.asked.at(-1)).toEqual(['POST', 'https://studies.test/api/v1/studies/sha256%3As/leave']);
    stop();
  });
});
