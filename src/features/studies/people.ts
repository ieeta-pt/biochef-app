import { joinRequestProblem } from '../../core/joinCheck';
import type { SignedRequest, Trust } from '../../core/joinCheck';
import { tokenClaims } from '../../core/signed';
import { loginTrust } from '../../services/login/login';
import { studies } from '../../services/studies';
import type { Invitation, NewInvitation, StoredJoinRequest } from '../../services/studies';
import { codeOf, INVITE_WORDS } from './inviting';
import { personName } from './study';

export const ROLE = 'runs_jobs';

// A link that did not go by email lives only here, in memory: it is a secret, and it works once.
const links = new Map<string, string>();
export const unsentLink = (invitation: string) => links.get(invitation) ?? null;

export async function invite(id: string, email: string): Promise<NewInvitation> {
  const made = await studies.invite(id, email, ROLE);
  if (!made.emailed) links.set(made.invitation_id, made.link);
  return made;
}

// One request for each person. Those that did not go stay in the list, to send again.
export async function inviteAll(id: string, emails: string[]): Promise<{ left: string[]; problem: string | null }> {
  const left: string[] = [];
  let problem: string | null = null;
  for (const email of emails) {
    try {
      await invite(id, email);
    } catch (error) {
      left.push(email);
      problem ??= error instanceof Error ? error.message : String(error);
    }
  }
  return { left, problem };
}

export type Asking = {
  request: StoredJoinRequest;
  // The address the invitation went to, and the one the account gives, when LS Login says it.
  invited: string | null;
  account: string | null;
  name: string;
  sub: string;
  code: string;
  problem: string | null;
};
export type People = { invitations: Invitation[]; asking: Asking[]; confirmed: Asking[] };

export async function asking(request: StoredJoinRequest, id: string, invitations: Invitation[], trust: Trust | null): Promise<Asking> {
  const doc = request.join_request;
  const email = tokenClaims(doc.binding_token).email;
  return {
    request,
    invited: invitations.find((i) => i.join_request === request.digest)?.email ?? null,
    account: typeof email === 'string' ? email : null,
    name: personName(doc),
    sub: doc.ls_aai_id,
    code: await codeOf(doc),
    problem: trust ? await joinRequestProblem(doc as SignedRequest, id, trust) : INVITE_WORDS.cannotCheck,
  };
}

// Each request is checked with what LS Login publishes now, before anyone can confirm it.
export async function loadPeople(id: string): Promise<People> {
  const [requests, invitations] = await Promise.all([studies.joinRequests(id), studies.invitations(id)]);
  const open = requests.filter((r) => r.left_at === null);
  const waiting = open.filter((r) => !r.accepted);
  const trust = waiting.length ? await loginTrust().catch(() => null) : null;
  return {
    invitations,
    asking: await Promise.all(waiting.map((r) => asking(r, id, invitations, trust))),
    confirmed: await Promise.all(open.filter((r) => r.accepted).map((r) => asking(r, id, invitations, null))),
  };
}
