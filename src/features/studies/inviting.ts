import { draftProblem } from '../../core/joinCheck';
import type { SignedDraft } from '../../core/joinCheck';
import { keyCode, keysNonce } from '../../core/signed';
import { ApiError, NotFound } from '../../services/http';
import { bindKeys, currentKeys, sign } from '../../services/keys';
import { loginTrust, PHRASES, session } from '../../services/login/login';
import { studies } from '../../services/studies';
import type { JoinRequest, OpenedInvitation } from '../../services/studies';
import { openedInvitation } from '../../services/studies/opened';
import type { Opened } from '../../services/studies/opened';
import { personName } from './study';

// What LS Login gives back to the invitation, so accepting goes on by itself after the keys are tied.
export const ACCEPT_NOTE = 'invitation';

export const INVITE_WORDS = {
  notValid: 'This invitation is not valid any more. Ask who sent it for a new one.',
  notEmailed: 'The email did not go. Send this link yourself. It works once.',
  keysOnPhone: "Your keys stay in this phone's browser. If you work on a computer, open the link there, or save a copy to bring them.",
  cannotCheck: 'LS Login is not answering, so BioChef could not check who this is. Try again in a moment.',
  notTheStudy: 'The registry sent another study than the one in the link, so BioChef will not open it.',
};

const gone = (error: unknown) => error instanceof NotFound || (error instanceof ApiError && error.status === 409);

export type Opening =
  | { kind: 'not-valid' }
  | { kind: 'wrong'; problem: string }
  | { kind: 'open'; opened: OpenedInvitation; inviter: string };

// Opens it without using it up, and checks the draft against the link before showing a word of it.
export async function openInvitation(stash: Opened): Promise<Opening> {
  let opened: OpenedInvitation;
  try {
    opened = await studies.openInvitation(stash.id, stash.secret);
  } catch (error) {
    if (gone(error)) return { kind: 'not-valid' };
    throw error;
  }
  if (opened.study_id !== stash.id) return { kind: 'wrong', problem: INVITE_WORDS.notTheStudy };
  const problem = await draftProblem(opened.draft as SignedDraft, stash.id, await loginTrust());
  if (problem) return { kind: 'wrong', problem };
  return { kind: 'open', opened, inviter: personName(opened.draft.proposer) };
}

export type Accepting = { kind: 'needs-keys' } | { kind: 'left-to-bind' } | { kind: 'sent' } | { kind: 'not-valid' };

// Signs the request once and keeps it in this tab, so a reload or a lost answer sends the same one.
export async function acceptInvitation(stash: Opened, role: string, now = new Date()): Promise<Accepting> {
  let signed = stash.signed;
  if (!signed) {
    const keys = await currentKeys();
    if (!keys) return { kind: 'needs-keys' };
    if (!keys.bindingToken) {
      await bindKeys(ACCEPT_NOTE);
      return { kind: 'left-to-bind' };
    }
    const person = session()?.person;
    if (!person) throw new Error(PHRASES.ended);
    signed = (await sign({
      schema: 'biochef.join-request.v1',
      study_id: stash.id,
      role,
      ls_aai_id: person.sub,
      signing_key: keys.signingKey,
      result_key: keys.resultKey,
      binding_token: keys.bindingToken,
      at: now.toISOString().replace(/\.\d+Z$/, 'Z'),
    })) as JoinRequest;
    openedInvitation.write({ ...stash, signed });
  }
  try {
    await studies.join(stash.id, signed, stash.secret);
  } catch (error) {
    if (!gone(error)) throw error;
    openedInvitation.clear();
    return { kind: 'not-valid' };
  }
  openedInvitation.clear();
  return { kind: 'sent' };
}

export async function declineInvitation(stash: Opened): Promise<void> {
  try {
    await studies.declineInvitation(stash.id, stash.secret);
  } catch (error) {
    if (!gone(error)) throw error;
  }
  openedInvitation.clear();
}

export const codeOf = async (keys: Pick<JoinRequest, 'signing_key' | 'result_key'>) => keyCode(await keysNonce(keys.signing_key, keys.result_key));
