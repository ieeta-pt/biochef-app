import type { AtNode } from '../../core/decisions';
import type { Schemas } from '../coordinator';
import { sendJson } from '../http';
import { studiesSettings } from '../studiesConfig';
import { readAgain } from '../studiesFeed';

// The studies registry describes its bodies as objects with no shape, so the routes are written
// here by hand. The signed documents are the same models the coordinator describes.
export type StudyDraft = Schemas['StudyDraft'];
export type StudyVersion = Schemas['StudyVersion'];
export type JoinRequest = Schemas['JoinRequest'];
export type Acceptance = Schemas['Acceptance'];
export type StudyEnd = Schemas['StudyEnd'];
export type Workflow = Schemas['Workflow'];

export type Role = 'proposer' | 'member' | 'pending';

export type StudySummary = {
  study_id: string;
  goal: string;
  role: Role;
  name: string | null;
  starts_at: string | null;
  nodes: string[];
  proposer_name: string | null;
  latest_version: number | null;
  ends_at: string | null;
};

// `end` is the end that names it. A registry from before it was there gives only the one of the newest, in the study.
export type StoredVersion = { version: number; digest: string; stored_at: string; study_version: StudyVersion; acceptances: Acceptance[]; nodes: AtNode[]; end?: StudyEnd | null };
export type StoredWorkflow = {
  digest: string;
  study_version: number;
  withdrawn: boolean;
  workflow: Workflow;
  about: { name: string; canvas: unknown } | null;
  added_by: string | null;
  added_at: string;
  asked_at: string | null;
  nodes: AtNode[];
};
export type StudyView = { study_id: string; role: Role; draft: StudyDraft; versions: StoredVersion[]; workflows: StoredWorkflow[]; end: StudyEnd | null; statement: unknown };

export type InvitationState = 'sent' | 'not_sent' | 'used' | 'declined' | 'expired' | 'canceled';
export type Invitation = { invitation_id: string; email: string | null; role: string; state: InvitationState; sent_at: string | null; expires_at: string; used_at: string | null; join_request: string | null };
export type OpenedInvitation = { study_id: string; draft: StudyDraft; role: string; invited_by: string | null; expires_at: string };
export type StoredJoinRequest = { digest: string; role: string; accepted: boolean; left_at: string | null; join_request: JoinRequest };
export type NewInvitation = { invitation_id: string; expires_at: string; link: string; emailed: boolean };
export type MyInvitation = { name: string; invited_by: string | null; expires_at: string };
export type AboutWorkflow = { name: string; canvas: unknown };

const SERVICE = 'The studies registry';
const url = (path: string) => `${studiesSettings().studiesUrl}/api/v1${path}`;
// After anything the person changed, what the tab had read is old.
const call = async <T>(method: string, path: string, body?: unknown) => {
  const answer = await sendJson<T>(SERVICE, url(path), method, body);
  if (method !== 'GET') readAgain();
  return answer;
};
const at = (id: string, ...rest: (string | number)[]) =>
  ['/studies', id, ...rest].map((part, index) => (index === 0 ? part : encodeURIComponent(String(part)))).join('/');

export const studies = {
  list: () => call<StudySummary[]>('GET', '/studies'),
  create: (draft: StudyDraft) => call<{ study_id: string }>('POST', '/studies', draft),
  view: (id: string) => call<StudyView>('GET', at(id)),
  draft: (id: string) => call<{ study_id: string; draft: StudyDraft }>('GET', at(id, 'draft')),

  invite: (id: string, email: string, role: string) => call<NewInvitation>('POST', at(id, 'invitations'), { email, role }),
  invitations: (id: string) => call<Invitation[]>('GET', at(id, 'invitations')),
  cancelInvitation: (id: string, invitation: string) => call<void>('DELETE', at(id, 'invitations', invitation)),
  openInvitation: (id: string, secret: string) => call<OpenedInvitation>('POST', at(id, 'invitations', 'open'), { secret }),
  declineInvitation: (id: string, secret: string) => call<void>('POST', at(id, 'invitations', 'decline'), { secret }),
  myInvitations: () => call<MyInvitation[]>('GET', '/invitations'),

  // Without the secret it serves only whoever already has a request in the study.
  join: (id: string, join_request: JoinRequest, secret?: string) => call<{ digest: string }>('POST', at(id, 'join-requests'), { join_request, secret }),
  joinRequests: (id: string) => call<StoredJoinRequest[]>('GET', at(id, 'join-requests')),
  withdrawJoinRequest: (id: string) => call<void>('DELETE', at(id, 'join-requests', 'mine')),
  acceptJoinRequest: (id: string, digest: string) => call<void>('POST', at(id, 'join-requests', digest, 'accept')),
  refuseJoinRequest: (id: string, digest: string) => call<void>('POST', at(id, 'join-requests', digest, 'refuse')),

  addVersion: (id: string, version: StudyVersion) => call<{ digest: string }>('POST', at(id, 'versions'), version),
  accept: (id: string, version: number, acceptance: Acceptance) =>
    call<void>('POST', at(id, 'versions', version, 'acceptances'), { acceptance, sealed_tokens: {} }),
  end: (id: string, end: StudyEnd) => call<void>('POST', at(id, 'end'), end),
  leave: (id: string) => call<void>('POST', at(id, 'leave')),

  addWorkflow: (id: string, body: { study_version: number; workflow: Workflow; about?: AboutWorkflow; ask?: boolean }) =>
    call<{ digest: string }>('POST', at(id, 'workflows'), body),
  askWorkflow: (id: string, digest: string) => call<void>('POST', at(id, 'workflows', digest, 'ask')),
  withdrawWorkflow: (id: string, digest: string) => call<void>('POST', at(id, 'workflows', digest, 'withdraw')),
};
