import { describe, expect, it } from 'vitest';
import { base64Length, jobRequest, MAX_PAYLOAD, notAfter, payloadOf, requestId, sentText, tooLarge } from './jobRequest';
import { sha256 } from './signed';

const NOW = Date.parse('2027-01-10T12:00:00Z');
const ENDS = '2027-06-30T00:00:00Z';
const TOKEN_ENDS = NOW + 3600_000;

describe('a run request', () => {
  it('has an id of 22 characters the coordinator takes, a new one each time', () => {
    const ids = Array.from({ length: 50 }, requestId);
    for (const id of ids) expect(id).toMatch(/^[A-Za-z0-9_-]{22}$/);
    expect(new Set(ids).size).toBe(50);
  });

  it('waits three days for a node in none, the token for one in request, and for one in own unless it took a run before', () => {
    expect(notAfter({ mode: 'none', endsAt: ENDS, now: NOW })).toBe('2027-01-13T12:00:00Z');
    expect(notAfter({ mode: 'request', tokenEnds: TOKEN_ENDS, endsAt: ENDS, now: NOW })).toBe('2027-01-10T13:00:00Z');
    expect(notAfter({ mode: 'request', tokenEnds: TOKEN_ENDS, tookOneBefore: true, endsAt: ENDS, now: NOW })).toBe('2027-01-10T13:00:00Z');
    expect(notAfter({ mode: 'own', tokenEnds: TOKEN_ENDS, endsAt: ENDS, now: NOW })).toBe('2027-01-10T13:00:00Z');
    expect(notAfter({ mode: 'own', tokenEnds: TOKEN_ENDS, tookOneBefore: true, endsAt: ENDS, now: NOW })).toBe('2027-01-13T12:00:00Z');
  });

  it('never waits past the end of the study', () => {
    expect(notAfter({ mode: 'none', endsAt: '2027-01-11T00:00:00Z', now: NOW })).toBe('2027-01-11T00:00:00Z');
    expect(notAfter({ mode: 'request', tokenEnds: TOKEN_ENDS, endsAt: '2027-01-10T12:30:00Z', now: NOW })).toBe('2027-01-10T12:30:00Z');
  });

  it('puts the workflow and the dataset of each input in the payload, and names its digest and the sealed token', async () => {
    const payload = payloadOf({ nodes: [] }, { 'input-1': 'node-a-reads' });
    expect(JSON.parse(payload)).toEqual({ workflow: { nodes: [] }, inputs: { 'input-1': { dataset: 'node-a-reads' } } });
    const fields = { request_id: 'x'.repeat(22), study_id: 's', study_version: 1, study_digest: 'd', workflow_digest: 'w', member: 'm-01', node: 'node-a', datasets: ['node-a-reads'], not_after: '2027-01-13T12:00:00Z' };
    const token = new Uint8Array([1, 2, 3]);
    const request = await jobRequest(fields, payload, token);
    expect(request.payload_digest).toBe(await sha256(new TextEncoder().encode(payload)));
    expect(request.token_digest).toBe(await sha256(token));
    expect('token_digest' in (await jobRequest(fields, payload))).toBe(false);
  });

  it('says how much a payload has over what a node takes', () => {
    const fits = (MAX_PAYLOAD / 4) * 3;
    expect(base64Length(fits)).toBe(MAX_PAYLOAD);
    expect(tooLarge('node-a', fits)).toBeNull();
    expect(tooLarge('node-a', fits + 1)).toBe('The workflow for node-a is 1 KB more than a node takes, so nothing was sent. Make its longest parameters shorter.');
    expect(tooLarge('node-a', fits + 3 * 1024)).toMatch(/^The workflow for node-a is 4 KB more/);
  });

  it('says where it went', () => {
    expect(sentText(['node-a'])).toBe('Sent to node-a.');
    expect(sentText(['node-a', 'node-b', 'node-c'])).toBe('Sent to node-a, node-b and node-c.');
  });
});
