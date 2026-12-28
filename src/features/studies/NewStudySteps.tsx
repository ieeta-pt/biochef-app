import { X } from 'lucide-react';
import { useState } from 'react';
import type { ReactNode } from 'react';
import { nodeLetter } from '../../core/siteData';
import { cleanName, COUNT_TYPES, emailProblem, gone, MIN_COUNT, picked } from '../../core/studyDraft';
import type { StudyForm } from '../../core/studyDraft';
import { names } from '../../core/studyNews';
import type { Words } from '../../core/studyWords';
import type { ReadList } from '../../services/siteList';
import { SiteListExpired } from '../../services/siteList';
import { Button } from '../../ui/Button';
import { DatasetCard } from '../../ui/DatasetCard';
import { Field } from '../../ui/Field';
import { focusRing } from '../../ui/focus';
import { Input } from '../../ui/Input';
import { NodeMark } from '../../ui/NodeMark';
import { Spinner } from '../../ui/Spinner';
import { TextArea } from '../../ui/TextArea';
import { typeDefinitions } from '../../utils/typeDefinitions';

export const TITLES = ['What it is for', 'Data', 'What may leave', 'People', 'Sign and send'];
export const LEADS = [
  'What the study is for, and until when the nodes give access.',
  'Ask each node for the data that fits the study. Its manager says yes or no.',
  'What may come out of each node.',
  'The people you will invite. Each one accepts and you confirm them, and only then do they go into version 1.',
  'Read what you are signing. The people you invite read the same.',
];

export type ListState = { state: 'loading' } | { state: 'ready'; read: ReadList } | { state: 'failed'; reason: string; retry: () => void };
export type Change = (change: Partial<StudyForm>) => void;

const tick = 'mt-0.5 size-[18px] shrink-0 accent-action';
const pick = `box-border flex cursor-pointer items-start gap-3 rounded-[10px] border border-solid border-line-soft px-3 py-2.5 has-checked:border-action has-checked:bg-tint focus-within:outline-2 focus-within:outline-offset-1 focus-within:outline-action`;
const note = 'm-0 text-[13px] leading-[18px] text-muted';
const ALL_TYPES = typeDefinitions.map((type) => type.id as string);

export function stepSummary(step: number, form: StudyForm, signed: boolean): string {
  const nodes = Object.values(form.data).filter((ids) => ids.length).length;
  const count = picked(form);
  return [
    cleanName(form.name).trim() || 'Not filled in yet',
    count ? `${count} ${count === 1 ? 'dataset' : 'datasets'} in ${nodes} ${nodes === 1 ? 'node' : 'nodes'}` : 'No data yet',
    form.leaves === 'counts' ? 'Counts and summaries' : 'Files of other types',
    form.emails.length ? `${form.emails.length} ${form.emails.length === 1 ? 'person' : 'people'} to invite` : 'Only you',
    signed ? 'Signed, not sent yet' : 'Not signed yet',
  ][step];
}

export function Purpose({ form, change, problem }: { form: StudyForm; change: Change; problem: string | null }) {
  return (
    <div className="flex flex-col gap-4">
      <Field label="Name">
        <Input value={form.name} onChange={(e) => change({ name: cleanName(e.target.value) })} />
      </Field>
      <Field label="What it is for">
        <TextArea rows={3} value={form.goal} onChange={(e) => change({ goal: e.target.value })} />
      </Field>
      <div className="grid grid-cols-2 gap-4 narrow:grid-cols-1">
        <Field label="Starts">
          <Input type="date" value={form.starts} onChange={(e) => change({ starts: e.target.value })} />
        </Field>
        <Field label="Ends">
          <Input type="date" value={form.ends} onChange={(e) => change({ ends: e.target.value })} />
        </Field>
      </div>
      <p className={note}>The nodes give access until the end of the last day, in UTC. The start is only to be read: nothing runs until each node accepts the study.</p>
      {problem && <p className="m-0 text-sm leading-5 font-semibold text-bad">{problem}</p>}
    </div>
  );
}

export function Data({ form, change, list }: { form: StudyForm; change: Change; list: ListState }) {
  if (list.state === 'loading') return <Spinner label="Loading the list of nodes" />;
  if (list.state === 'failed') {
    return (
      <div role="alert" className="flex flex-col items-start gap-3">
        <p className="m-0 font-semibold">The list of nodes did not load</p>
        <p className="m-0 text-sm text-soft">{list.reason}</p>
        <Button onClick={list.retry}>Try again</Button>
      </div>
    );
  }
  const { list: siteList, expired } = list.read;
  const lost = gone(form, siteList.nodes);
  const toggle = (node: string, id: string, on: boolean) => {
    const ids = form.data[node] ?? [];
    change({ data: { ...form.data, [node]: on ? [...ids, id] : ids.filter((x) => x !== id) } });
  };
  const chosen = siteList.nodes.filter((n) => (form.data[n.node] ?? []).some((id) => n.datasets.some((d) => d.id === id))).map((n) => n.node);
  const count = picked(form);
  return (
    <div className="flex flex-col gap-4">
      {expired && <p role="status" className="m-0 rounded-lg bg-warn-bg px-3 py-2 text-sm leading-5 text-warn">{new SiteListExpired(siteList).message} Until then, a study cannot be signed.</p>}
      {siteList.nodes.map((node, index) => (
        <fieldset key={node.node} className="m-0 flex min-w-0 flex-col gap-2 border-0 p-0">
          <legend className="mb-2 flex items-center gap-2 p-0 text-[15px] font-semibold">
            <NodeMark index={index} letter={nodeLetter(node.node)} name={node.node} nameShown size="small" />
            {node.node}
          </legend>
          {node.datasets.length === 0 && <p className={note}>{node.node} publishes no dataset.</p>}
          {node.datasets.map((dataset) => {
            const on = (form.data[node.node] ?? []).includes(dataset.id);
            return (
              <label key={dataset.id} className={pick}>
                <input type="checkbox" className={tick} checked={on} onChange={(e) => toggle(node.node, dataset.id, e.target.checked)} />
                <DatasetCard dataset={dataset} small />
              </label>
            );
          })}
        </fieldset>
      ))}
      {lost.length > 0 && (
        <div role="alert" className="flex flex-col items-start gap-2 rounded-lg bg-bad-bg px-3 py-2.5 text-sm leading-5 text-bad">
          <span>
            {lost.map((l) => (siteList.nodes.some((n) => n.node === l.node) ? `${l.node} no longer publishes ${l.datasets.join(', ')}.` : `${l.node} is no longer in the list of nodes.`)).join(' ')}
          </span>
          <Button
            onClick={() =>
              change({ data: Object.fromEntries(Object.entries(form.data).map(([node, ids]) => [node, ids.filter((id) => !lost.some((l) => l.node === node && l.datasets.includes(id)))])) })
            }
          >
            Take {lost.reduce((sum, l) => sum + l.datasets.length, 0) === 1 ? 'it' : 'them'} out
          </Button>
        </div>
      )}
      <p className="m-0 text-sm text-soft">{count ? `${count} ${count === 1 ? 'dataset' : 'datasets'} in ${names(chosen)}.` : 'Pick at least one dataset.'}</p>
    </div>
  );
}

function Choice({ checked, onPick, title, help, children }: { checked: boolean; onPick: () => void; title: string; help: string; children?: ReactNode }) {
  return (
    <label className={pick}>
      <input type="radio" name="what-may-leave" className={tick} checked={checked} onChange={onPick} />
      <span className="flex min-w-0 flex-col gap-0.5">
        <b className="text-sm leading-5 font-semibold">{title}</b>
        <span className="text-[13px] leading-[18px] text-soft">{help}</span>
        {children}
      </span>
    </label>
  );
}

export function Leaves({ form, change, problem }: { form: StudyForm; change: Change; problem: string | null }) {
  const [shown, setShown] = useState(String(form.minCount));
  const toggle = (type: string, on: boolean) => change({ types: on ? [...form.types, type] : form.types.filter((t) => t !== type) });
  return (
    <div className="flex flex-col gap-4">
      <fieldset className="m-0 flex flex-col gap-2 border-0 p-0">
        <legend className="mb-2 p-0 text-[13px] font-semibold text-soft">What may leave each node</legend>
        <Choice
          checked={form.leaves === 'counts'}
          onPick={() => change({ leaves: 'counts' })}
          title="Counts and summaries"
          help={`Tables of numbers and short text, as ${names(COUNT_TYPES)}. Each count comes from at least ${MIN_COUNT} people. Single records never leave.`}
        />
        <Choice checked={form.leaves === 'files'} onPick={() => change({ leaves: 'files' })} title="Files of other types" help="For a study that needs them. You choose the types." />
      </fieldset>
      {form.leaves === 'files' && (
        <div className="flex flex-col gap-2">
          <p className="m-0 rounded-lg bg-warn-bg px-3 py-2 text-sm leading-5 text-warn">A file like a VCF can hold the data of each person. The nodes will look at this closely.</p>
          <fieldset className="m-0 border-0 p-0">
            <legend className="mb-2 p-0 text-[13px] font-semibold text-soft">The types that may leave</legend>
            <div className="flex flex-wrap gap-2">
              {ALL_TYPES.map((type) => (
                <label key={type} className={`box-border inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-full border border-solid border-line px-3 text-sm has-checked:border-action has-checked:bg-tint focus-within:outline-2 focus-within:outline-offset-1 focus-within:outline-action`}>
                  <input type="checkbox" className="size-4 accent-action" checked={form.types.includes(type)} onChange={(e) => toggle(type, e.target.checked)} />
                  {type}
                </label>
              ))}
            </div>
          </fieldset>
        </div>
      )}
      <div className="max-w-[260px]">
        <Field label="Each count from at least, in people" help={`It can go up, never below ${MIN_COUNT}.`}>
          <Input
           
            type="number"
            inputMode="numeric"
            min={MIN_COUNT}
            step={1}
            value={shown}
            onChange={(e) => {
              setShown(e.target.value);
              change({ minCount: e.target.value.trim() === '' ? Number.NaN : Number(e.target.value) });
            }}
          />
        </Field>
      </div>
      <p className={note}>Today each node checks the type and the size of what leaves by itself. Whether each count comes from enough people is for a person in the node to confirm.</p>
      {problem && <p className="m-0 text-sm leading-5 font-semibold text-bad">{problem}</p>}
    </div>
  );
}

export function People({ form, change }: { form: StudyForm; change: Change }) {
  const [email, setEmail] = useState('');
  const [problem, setProblem] = useState('');
  const add = () => {
    const typed = email.trim();
    const wrong = emailProblem(typed, form.emails);
    setProblem(wrong ?? '');
    if (wrong) return;
    change({ emails: [...form.emails, typed] });
    setEmail('');
  };
  const row = 'flex min-h-14 items-center gap-3 border-0 border-b border-solid border-line-soft py-2';
  return (
    <div className="flex flex-col gap-4">
      <ul className="m-0 list-none p-0">
        <li className={row}>
          <span className="flex min-w-0 grow flex-col">
            <b className="font-semibold">You</b>
            <span className="text-[13px] leading-[18px] text-muted">You propose the study and sign it</span>
          </span>
          <span className="text-sm text-soft">Runs workflows</span>
        </li>
        {form.emails.map((address) => (
          <li key={address} className={row}>
            <span className="flex min-w-0 grow flex-col">
              <b className="font-semibold break-all">{address}</b>
              <span className="text-[13px] leading-[18px] text-muted">Not invited yet</span>
            </span>
            <span className="text-sm text-soft narrow:hidden">Runs workflows</span>
            <button
              type="button"
              aria-label={`Take ${address} out`}
              onClick={() => change({ emails: form.emails.filter((e) => e !== address) })}
              className={`inline-flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-[10px] border-0 bg-transparent text-soft hover:bg-line-soft ${focusRing}`}
            >
              <X aria-hidden="true" size={18} />
            </button>
          </li>
        ))}
      </ul>
      <div className="flex items-end gap-2">
        <div className="min-w-0 grow">
          <Field label="Add someone by email" error={problem || undefined}>
            <Input
             
              type="email"
              autoComplete="off"
              placeholder="name@institution.org"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  add();
                }
              }}
            />
          </Field>
        </div>
        <div className={problem ? 'mb-[26px]' : ''}>
          <Button onClick={add}>Add</Button>
        </div>
      </div>
      <p className={note}>They are kept with the draft, and each one gets an email once you sign it. The link works once, for 7 days. They sign in with LS Login and accept, so you don’t need to know if they have an account.</p>
      <dl className="m-0 text-[13px] leading-[18px]">
        <dt className="font-semibold">Runs workflows</dt>
        <dd className="m-0 text-muted">Adds workflows, runs them in the nodes and sees the results.</dd>
      </dl>
    </div>
  );
}

// What is signed, point by point, and what version 1 will add later.
export function Signing({ words, later, step }: { words: Words | Error; later: string[]; step: number | null }) {
  if (words instanceof Error) return <p role="alert" className="m-0 text-sm font-semibold text-bad">{words.message}</p>;
  const lit = step === 0 ? 0 : step === 1 ? 1 : -1;
  return (
    <div className="flex flex-col gap-3">
      <p className="m-0 text-[13px] leading-[18px] text-soft">{words.title}</p>
      <ol className="m-0 flex list-none flex-col gap-1 p-0 [counter-reset:point]">
        {words.points.map((point, index) => (
          <li
            key={point.fields.join() || index}
            className={`relative box-border rounded-md py-2 pr-2 pl-9 text-sm leading-5 break-words whitespace-pre-line [counter-increment:point] before:absolute before:left-3 before:font-semibold before:text-action-dark before:content-[counter(point)] ${index === lit ? 'border-0 border-l-[3px] border-solid border-action bg-white' : ''}`}
          >
            {point.text}
          </li>
        ))}
      </ol>
      <div className={`flex flex-col gap-1 rounded-md ${step === 2 || step === 3 ? 'bg-white' : ''} py-2`}>
        <p className="m-0 text-[13px] leading-[18px] font-semibold text-soft">In version 1, which you sign later</p>
        <ul className="m-0 flex list-disc flex-col gap-1 pl-5 text-sm leading-5 text-soft">
          {later.map((text) => <li key={text} className="break-words">{text}</li>)}
        </ul>
      </div>
    </div>
  );
}
