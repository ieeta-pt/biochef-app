import { inTurns } from '../core/inTurns';
import { joinBody } from '../core/joinCheck';
import { keysNonce } from '../core/signed';
import type { MemberKey } from '../core/signed';
import { NeedsLogin } from './http';
import { currentKeys, sign, tieAgain } from './keys';
import { session } from './login/login';
import { studies } from './studies';
import type { JoinRequest, StoredVersion, StudySummary } from './studies';
import { keptNewKeys } from './studies/kept';

// Someone who makes new keys goes on in a study only with a new version of it. They send the new keys
// as a request to join, without an invitation, and whoever created the study confirms it is them.

export const TIED = 'LS Login tied your keys to you again. Send them once more.';
export const GONE = 'You are no longer in this study.';

const nonceOf = (keys: { signing_key: MemberKey; result_key: string }) => keysNonce(keys.signing_key, keys.result_key);
const own = async (id: string) => (await studies.joinRequests(id)).find((r) => r.left_at === null);

// How the keys of this browser stand in a study whose version has this person: the ones it has, others
// that wait for its next version, or others it does not know of. Null without keys here.
export async function keysIn(id: string, version: Pick<StoredVersion, 'study_version'>, sub: string | undefined): Promise<'same' | 'waiting' | 'other' | null> {
  const me = version.study_version.members.find((m) => 'ls_aai_id' in m && m.ls_aai_id === sub);
  const keys = await currentKeys().catch(() => null);
  if (!keys || !me || !('signing_key' in me)) return null;
  if ((await nonceOf(me)) === keys.nonce) return 'same';
  // Whoever created the study keeps the keys it has, so no others wait for them.
  if (me.member === version.study_version.proposer) return 'other';
  const request = await own(id);
  return request?.accepted && (await nonceOf(request.join_request)) === keys.nonce ? 'waiting' : 'other';
}

// The studies going on that have other keys for this person than the ones in this browser, and the names
// of those that could not be read. In one they created, the keys never change.
export type OtherKeys = { id: string; name: string; by: string | null; created: boolean };
export async function studiesWithOtherKeys(now = new Date()): Promise<{ other: OtherKeys[]; unread: string[] }> {
  const keys = await currentKeys();
  if (!keys) return { other: [], unread: [] };
  const open = (await studies.list()).filter((s) => !s.ends_at || Date.parse(s.ends_at) > now.getTime());
  const other = async (s: StudySummary): Promise<boolean> => {
    if (s.role === 'proposer') return (await nonceOf((await studies.draft(s.study_id)).draft.proposer)) !== keys.nonce;
    const request = await own(s.study_id);
    return request !== undefined && (await nonceOf(request.join_request)) !== keys.nonce;
  };
  const unread: string[] = [];
  const read = await inTurns(open, async (s): Promise<OtherKeys | null> => {
    const name = s.name?.trim() || s.goal;
    try {
      return (await other(s)) ? { id: s.study_id, name, by: s.proposer_name, created: s.role === 'proposer' } : null;
    } catch (error) {
      if (error instanceof NeedsLogin) throw error;
      console.warn('Whether a study has other keys was not read', error);
      unread.push(name);
      return null;
    }
  });
  return { other: read.filter((study) => study !== null), unread };
}

// Sends the keys of this browser to a study the person is in already. False when the page leaves for
// LS Login, which ties them again.
export async function sendNewKeys(id: string, now = new Date()): Promise<boolean> {
  const keys = await currentKeys();
  const person = session()?.person;
  if (!person) throw new NeedsLogin();
  if (!keys?.bindingToken) throw new Error('LS Login hasn’t tied these keys to you yet. Tie them, and send them then.');
  const request = await own(id);
  if (!request) throw new Error(GONE);
  const signed = (await sign(joinBody({ id, role: request.role, sub: person.sub, keys: { ...keys, bindingToken: keys.bindingToken }, at: now }))) as JoinRequest;
  try {
    await studies.join(id, signed);
  } catch (error) {
    if (await tieAgain(error, TIED)) return false;
    throw error;
  }
  keptNewKeys.write(id, keys.nonce);
  return true;
}
