import { useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { UNNAMED } from '../../core/approvals';
import type { ApprovedWorkflow } from '../../core/approvals';
import { digest } from '../../core/signed';
import { ended, names } from '../../core/studyNews';
import { sendToBuilder } from '../../services/forBuilder';
import type { ForBuilder } from '../../services/forBuilder';
import { versionIn } from '../../services/inStudy';
import { session } from '../../services/login/login';
import { managersRead } from '../../services/managersRead';
import { studies } from '../../services/studies';
import type { StoredVersion, StoredWorkflow } from '../../services/studies';
import { Button } from '../../ui/Button';
import { Dialog, DialogClose } from '../../ui/Dialog';
import type { MenuItem } from '../../ui/Menu';
import { WhatManagersRead } from '../../ui/WhatManagersRead';
import { wrongOf } from './again';
import type { Wrong } from './again';
import { WrongLine } from './parts';
import { personName, studyName } from './study';
import type { Study } from './study';

export const NOT_ITS_DIGEST = 'The registry gives this workflow a digest that is not its own, so the nodes were not asked. Reload the page, or share it again from the builder.';

// A workflow of the study as the builder takes it, with how it stands in the study.
export const forBuilder = (study: Study, w: StoredWorkflow): ForBuilder => ({
  name: w.about?.name ?? UNNAMED,
  drawing: w.about?.canvas ?? null,
  workflow: w.workflow,
  digest: w.digest,
  study: {
    id: study.summary.study_id,
    name: studyName(study.summary),
    ...versionIn(study.view!, w.digest),
    approved: (study.approvals?.find((each) => each.stored.digest === w.digest)?.cells ?? []).filter((cell) => cell.state === 'approved').map((cell) => cell.node),
  },
});

export type Actions = {
  // Who shared it, "you" or their name.
  who: (w: StoredWorkflow) => string;
  open: (w: StoredWorkflow) => void;
  // Null when the person cannot ask.
  ask: (w: StoredWorkflow) => (() => void) | null;
  menu: (w: StoredWorkflow) => MenuItem[];
  dialogs: ReactNode;
};

// What a person does with a workflow of a study: asks the nodes to approve it, opens it in the builder,
// and takes it back.
export function useWorkflowActions(study: Study, version: StoredVersion, reload: () => void): Actions {
  const navigate = useNavigate();
  // What the managers read is made once, when it opens, so it does not change under whoever is reading it.
  const [asking, setAsking] = useState<{ stored: StoredWorkflow; read: ReturnType<typeof managersRead> } | null>(null);
  const [taking, setTaking] = useState<StoredWorkflow | null>(null);
  const [wrong, setWrong] = useState<Wrong | null>(null);
  const [busy, setBusy] = useState(false);
  // A second press before the first answer sends nothing more.
  const sending = useRef(false);

  const members = version.study_version.members;
  const me = members.find((m) => 'ls_aai_id' in m && m.ls_aai_id === session()?.person.sub)?.member;
  const send = (work: () => Promise<void>, done: () => void) => async () => {
    if (sending.current) return;
    sending.current = true;
    setBusy(true);
    setWrong(null);
    try {
      await work();
      done();
      reload();
    } catch (error) {
      setWrong(wrongOf(error));
    } finally {
      sending.current = false;
      setBusy(false);
    }
  };
  // The digest goes as it is made here from the workflow the registry keeps. When the registry says
  // another, nothing goes, so an approval is never asked for a workflow nobody read.
  const ask = send(async () => {
    const own = await digest(asking!.stored.workflow);
    if (own !== asking!.stored.digest) throw new Error(NOT_ITS_DIGEST);
    await studies.askWorkflow(study.summary.study_id, own);
  }, () => setAsking(null));
  const takeBack = send(() => studies.withdrawWorkflow(study.summary.study_id, taking!.digest), () => setTaking(null));

  const open = (w: StoredWorkflow) => {
    sendToBuilder(forBuilder(study, w));
    navigate('/build');
  };
  const mayTakeBack = (w: StoredWorkflow) => !w.withdrawn && (w.added_by === me || study.summary.role === 'proposer');
  const undecided = study.nodes.filter((n) => n.state !== 'approved').map((n) => n.node);
  const nameOf = (w?: StoredWorkflow | null) => w?.about?.name ?? UNNAMED;

  return {
    who: (w) => {
      if (w.added_by === null) return 'someone who left the study';
      if (w.added_by === me) return 'you';
      const person = members.find((m) => m.member === w.added_by);
      return person && 'binding_token' in person ? personName(person) : w.added_by;
    },
    open,
    ask: (w) => {
      if (w.withdrawn || me === undefined || study.facts.goesIn || ended(study.facts, new Date())) return null;
      return () => {
        setWrong(null);
        setAsking({ stored: w, read: managersRead(w.workflow as unknown as ApprovedWorkflow, version.study_version.output_rules.types) });
      };
    },
    menu: (w) => [
      { label: 'Open in the builder', onClick: () => open(w) },
      ...(mayTakeBack(w)
        ? [{ label: 'Take it back', apart: true, onClick: () => {
            setWrong(null);
            setTaking(w);
          } }]
        : []),
    ],
    dialogs: (
      <>
        <Dialog
          open={asking !== null}
          onOpenChange={(next) => !next && setAsking(null)}
          title={`Ask the nodes to approve “${nameOf(asking?.stored)}”?`}
          description={`The manager of each node reads this and decides. It runs in a node only after that node approves it.${undecided.length ? ` ${names(undecided)} ${undecided.length === 1 ? 'decides' : 'decide'} about version ${version.version} of the study first.` : ''}`}
          actions={
            <>
              <DialogClose><Button>Not now</Button></DialogClose>
              <Button variant="primary" busy={busy} onClick={() => void ask()}>Ask the nodes</Button>
            </>
          }
        >
          {asking && <WhatManagersRead read={asking.read} />}
          {wrong && <div className="mt-3"><WrongLine wrong={wrong} /></div>}
        </Dialog>
        <Dialog
          open={taking !== null}
          onOpenChange={(next) => !next && setTaking(null)}
          title={`Take back “${nameOf(taking)}”?`}
          description="It stays in the study for the runs already made, and it does not run again from the editor. You can’t undo it."
          actions={
            <>
              <DialogClose><Button>Keep it</Button></DialogClose>
              <Button variant="danger" busy={busy} onClick={() => void takeBack()}>Take it back</Button>
            </>
          }
        >
          {wrong && <WrongLine wrong={wrong} />}
        </Dialog>
      </>
    ),
  };
}
