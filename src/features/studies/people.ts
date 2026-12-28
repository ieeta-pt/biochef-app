import { CHECK, joinRequestProblem } from '../../core/joinCheck';
import type { SignedRequest, Trust } from '../../core/joinCheck';
import { digest, tokenClaims } from '../../core/signed';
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
export async function inviteAll(id: string, emails: string[]): Promise<{ left: string[]; error: unknown }> {
  const left: string[] = [];
  let first: unknown = null;
  for (const email of emails) {
    try {
      await invite(id, email);
    } catch (error) {
      left.push(email);
      first ??= error;
    }
  }
  return { left, error: first };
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

async function asking(request: StoredJoinRequest, invitations: Invitation[], problem: string | null): Promise<Asking> {
  const doc = request.join_request;
  const email = tokenClaims(doc.binding_token).email;
  return {
    request,
    invited: invitations.find((i) => i.join_request === request.digest)?.email ?? null,
    account: typeof email === 'string' ? email : null,
    name: personName(doc),
    sub: doc.ls_aai_id,
    code: await codeOf(doc),
    problem,
  };
}

// The requests that passed for a study while BioChef is open, so looking again does not ask LS Login each time.
const passed = new Set<string>();

// Each request is checked with what LS Login publishes now, before anyone can confirm it. Confirming
// sends the digest, so it has to be the one of the request that is shown.
async function problemOf(request: StoredJoinRequest, own: string, id: string, trust: Trust | null): Promise<string | null> {
  if (request.digest !== own) return CHECK.digest;
  if (passed.has(`${id} ${own}`)) return null;
  if (!trust) return INVITE_WORDS.cannotCheck;
  const problem = await joinRequestProblem(request.join_request as SignedRequest, id, trust);
  if (!problem) passed.add(`${id} ${own}`);
  return problem;
}

export async function loadPeople(id: string): Promise<People> {
  const [requests, invitations] = await Promise.all([studies.joinRequests(id), studies.invitations(id)]);
  const open = await Promise.all(requests.filter((r) => r.left_at === null).map(async (request) => ({ request, own: await digest(request.join_request) })));
  const waiting = open.filter(({ request }) => !request.accepted);
  const trust = waiting.some(({ own }) => !passed.has(`${id} ${own}`)) ? await loginTrust().catch(() => null) : null;
  return {
    invitations,
    asking: await Promise.all(waiting.map(async ({ request, own }) => asking(request, invitations, await problemOf(request, own, id, trust)))),
    confirmed: await Promise.all(open.filter(({ request }) => request.accepted).map(({ request }) => asking(request, invitations, null))),
  };
}
