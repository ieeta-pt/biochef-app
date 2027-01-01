import type { Edits } from '../../core/nextVersion';
import { emptyForm } from '../../core/studyDraft';
import type { StudyForm, StudyPlan } from '../../core/studyDraft';
import { session } from '../login/login';
import type { Acceptance, StudyDraft, StudyVersion } from './index';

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

// The join requests this person confirmed in this browser, by the digest worked out here from each
// request and never the one the registry gives, in the order they were confirmed.
export type Confirmed = { digest: string; at: string };
const confirmedKey = (who: string, id: string) => `biochef.confirmed.${who}.${id}`;
export const keptConfirmed = {
  read: (id: string) => read<Confirmed[]>(whose((who) => confirmedKey(who, id))) ?? [],
  add: (id: string, digest: string, at: Date) => {
    const before = keptConfirmed.read(id).filter((c) => c.digest !== digest);
    write(whose((who) => confirmedKey(who, id)), [...before, { digest, at: at.toISOString() }]);
  },
};

// The keys this person sent from this browser to a study they were in already, by their nonce, so the
// page says that new keys wait and not a new member. Without it, it says the same as for anyone.
const newKeysKey = (who: string, id: string) => `biochef.new-keys.${who}.${id}`;
export const keptNewKeys = {
  read: (id: string) => read<string>(whose((who) => newKeysKey(who, id))),
  write: (id: string, nonce: string) => {
    try {
      write(whose((who) => newKeysKey(who, id)), nonce);
    } catch {
      // It only changes the words.
    }
  },
};

// What this person chose to change in a study they created, for its next version, until they sign it or
// undo it. The page still works in a browser that keeps nothing.
const editsKey = (who: string, id: string) => `biochef.next-version.${who}.${id}`;
export const keptEdits = {
  read: (id: string) => read<Edits>(whose((who) => editsKey(who, id))),
  write: (id: string, edits: Edits | null) => {
    const key = whose((who) => editsKey(who, id));
    if (!key) return;
    try {
      if (edits) localStorage.setItem(key, JSON.stringify(edits));
      else localStorage.removeItem(key);
    } catch {
      // It lasts as long as the page.
    }
  },
};

// A version and an acceptance once signed, so that sending again sends the same bytes.
export type KeptSigned = { version?: StudyVersion; acceptance?: Acceptance };
const signedKey = (who: string, id: string) => `biochef.study-signed.${who}.${id}`;
export const keptSigned = {
  read: (id: string) => read<KeptSigned>(whose((who) => signedKey(who, id))) ?? {},
  write: (id: string, value: KeptSigned) => write(whose((who) => signedKey(who, id)), value),
  clear: (id: string) => {
    const key = whose((who) => signedKey(who, id));
    if (key) localStorage.removeItem(key);
  },
};
