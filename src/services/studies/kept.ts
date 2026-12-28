import { emptyForm } from '../../core/studyDraft';
import type { StudyForm, StudyPlan } from '../../core/studyDraft';
import { session } from '../login/login';
import type { StudyDraft } from './index';

// What a person writes for a new study stays in this browser, under their name, until it is signed
// and the registry has it. The draft once signed stays too, so that sending again sends the same bytes.
export type KeptStudy = { form: StudyForm; step: number; signed: StudyDraft | null };

export class NotKept extends Error {
  constructor() {
    super('This browser does not keep what you write here, so it is lost when you leave the page.');
  }
}

const person = () => {
  const current = session();
  return current ? `${current.person.issuer}#${current.person.sub}` : null;
};
const formKey = (who: string) => `biochef.new-study.${who}`;
const planKey = (who: string, id: string) => `biochef.study-plan.${who}.${id}`;

function read<T>(key: string | null): T | null {
  if (!key) return null;
  try {
    const text = localStorage.getItem(key);
    return text ? (JSON.parse(text) as T) : null;
  } catch {
    return null;
  }
}

function write(key: string | null, value: unknown): void {
  if (!key) throw new NotKept();
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    throw new NotKept();
  }
}

const whose = (key: (who: string) => string) => {
  const who = person();
  return who ? key(who) : null;
};

export const keptStudy = {
  read: (): KeptStudy | null => {
    const kept = read<Partial<KeptStudy>>(whose(formKey));
    // An earlier page may have kept fewer fields than the form has now.
    return kept && { step: 0, signed: null, ...kept, form: { ...emptyForm(), ...kept.form } };
  },
  write: (value: KeptStudy) => write(whose(formKey), value),
  clear: () => {
    const key = whose(formKey);
    if (key) localStorage.removeItem(key);
  },
};

// The end, what may leave and the people, for version 1 of a study this person created here.
export const keptPlan = {
  read: (id: string) => read<StudyPlan>(whose((who) => planKey(who, id))),
  write: (id: string, plan: StudyPlan) => write(whose((who) => planKey(who, id)), plan),
};
