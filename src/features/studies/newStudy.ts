import { studyId } from '../../core/signed';
import { draftBody, stepProblems, studyPlan } from '../../core/studyDraft';
import { draftWords } from '../../core/studyWords';
import { ApiError, refused } from '../../services/http';
import { bindKeys, currentKeys, sign, tieAgain } from '../../services/keys';
import { PHRASES, session, tokenForAction } from '../../services/login/login';
import { currentSiteList } from '../../services/siteList';
import { studies } from '../../services/studies';
import type { StudyDraft } from '../../services/studies';
import { keptPlan, keptStudy } from '../../services/studies/kept';
import { inviteAll } from './people';
import type { KeptStudy } from '../../services/studies/kept';

// What LS Login gives back to this page, so that signing goes on by itself after the session is renewed
// or the keys are tied.
export const RENEWED = 'new-study-session';
export const BIND_NOTE = 'new-study';

export const NOT_THE_DIGEST =
  'The studies registry gave back another ID than the digest of the draft you signed, so BioChef stopped here. Nothing else was sent. Try again later, and tell whoever runs BioChef if it happens again.';

export class StepProblem extends Error {
  constructor(readonly step: number, message: string) {
    super(message);
  }
}

export type Signed = { kind: 'needs-keys' } | { kind: 'left' } | { kind: 'created'; id: string };

// Signs the draft once and keeps it, then sends it. Sending again after a failure sends the same
// bytes, which the registry answers with the same study. After a refusal, the next try signs a new one.
export async function signAndSend(kept: KeptStudy, now = new Date()): Promise<Signed> {
  const list = await currentSiteList();
  const problems = stepProblems(kept.form, list.nodes, now);
  const step = problems.findIndex((problem) => problem !== null);
  if (step >= 0) throw new StepProblem(step, problems[step]!);
  // The session may have ended while the person was writing.
  if ((await tokenForAction({ kind: RENEWED })) === null) return { kind: 'left' };

  let signed = kept.signed;
  if (!signed) {
    const keys = await currentKeys();
    if (!keys) return { kind: 'needs-keys' };
    if (!keys.bindingToken) {
      await bindKeys(BIND_NOTE);
      return { kind: 'left' };
    }
    const person = session()?.person;
    if (!person) throw new Error(PHRASES.ended);
    const proposer = { ls_aai_id: person.sub, signing_key: keys.signingKey, result_key: keys.resultKey, binding_token: keys.bindingToken };
    const body = draftBody(kept.form, list.nodes, proposer, now);
    // Throws on a field the words do not show, before anything is signed.
    draftWords(body);
    signed = (await sign(body)) as StudyDraft;
    keptStudy.write({ ...kept, signed });
  }

  let study_id: string;
  try {
    ({ study_id } = await studies.create(signed));
  } catch (error) {
    if (!refused(error)) throw error;
    keptStudy.write({ ...kept, signed: null });
    if (await tieAgain(error, BIND_NOTE)) return { kind: 'left' };
    throw new ApiError(`The studies registry did not take the draft. ${error.message}`, error.status, error.detail);
  }
  if (study_id !== (await studyId(signed))) throw new Error(NOT_THE_DIGEST);
  const plan = studyPlan(kept.form);
  keptPlan.write(study_id, plan);
  keptStudy.clear();
  // The invitations carry the signed draft, so they go only now. Those that fail wait on the study's page.
  const { left } = await inviteAll(study_id, plan.emails);
  if (left.length !== plan.emails.length) keptPlan.write(study_id, { ...plan, emails: left });
  return { kind: 'created', id: study_id };
}
