import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { shortDay } from '../../core/studyNews';
import { versionsByName } from '../../core/workflow/studyForm';
import { sendToBuilder } from '../../services/forBuilder';
import { session } from '../../services/login/login';
import { studies, type StoredVersion, type StoredWorkflow } from '../../services/studies';
import { Button } from '../../ui/Button';
import { Card } from '../../ui/Card';
import { Dialog, DialogClose } from '../../ui/Dialog';
import { focusRing } from '../../ui/focus';
import { personName, problemText, type Study } from './study';

export const NOT_SENT = 'Shared, not sent to the nodes yet';
export const TAKEN_BACK = 'Taken back. Nobody can run it again.';
export const UNNAMED = 'A workflow without a name';

// The workflows shared with this version of the study, newest first, each with its version among
// those that have the same name.
export function SharedWorkflows({ study, version, reload }: { study: Study; version: StoredVersion; reload: () => void }) {
  const navigate = useNavigate();
  const [asked, setAsked] = useState<StoredWorkflow | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [working, setWorking] = useState(false);
  const shared = (study.view?.workflows ?? []).filter((w) => w.study_version === version.version);
  const versions = versionsByName(shared);
  const members = version.study_version.members;
  const me = members.find((m) => 'ls_aai_id' in m && m.ls_aai_id === session()?.person.sub)?.member;
  const who = (member: string | null) => {
    if (member === null) return 'someone who left the study';
    if (member === me) return 'you';
    const person = members.find((m) => m.member === member);
    return person && 'binding_token' in person ? personName(person) : member;
  };
  const mayTakeBack = (w: StoredWorkflow) => !w.withdrawn && (w.added_by === me || study.summary.role === 'proposer');

  const open = (w: StoredWorkflow) => {
    sendToBuilder({ name: w.about?.name ?? UNNAMED, drawing: w.about?.canvas ?? null, workflow: w.workflow, digest: w.digest });
    navigate('/build');
  };
  const takeBack = async () => {
    if (!asked) return;
    setWorking(true);
    setProblem(null);
    try {
      await studies.withdrawWorkflow(study.summary.study_id, asked.digest);
      setAsked(null);
      reload();
    } catch (error) {
      setProblem(problemText(error));
    } finally {
      setWorking(false);
    }
  };

  const newest = [...shared].sort((a, b) => Date.parse(b.added_at) - Date.parse(a.added_at));
  return (
    <Card>
      <h2 className="m-0 mb-3 text-[17px] leading-6 font-semibold">Workflows</h2>
      {newest.length === 0 && (
        <p className="m-0 text-soft">
          No workflow yet. Share one from the{' '}
          <Link to="/build" className={`rounded-sm font-medium text-action-dark underline underline-offset-3 ${focusRing}`}>
            builder
          </Link>
          .
        </p>
      )}
      <ul className="m-0 list-none p-0">
        {newest.map((w) => (
          <li key={w.digest} className="flex flex-wrap items-center gap-x-4 gap-y-2 border-0 border-b border-solid border-line-soft py-3 last:border-b-0">
            <div className="flex min-w-0 flex-1 basis-[280px] flex-col gap-0.5">
              <span className="font-semibold break-words">
                {w.about?.name ?? UNNAMED}
                <span className="font-normal text-muted">, version {versions.get(w.digest)}</span>
              </span>
              <span className="text-sm text-soft">
                Shared by {who(w.added_by)} on {shortDay(w.added_at)}
              </span>
              <span className={`text-sm ${w.withdrawn ? 'text-muted' : 'text-soft'}`}>{w.withdrawn ? TAKEN_BACK : w.asked_at === null ? NOT_SENT : 'Sent to the nodes'}</span>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button onClick={() => open(w)}>Open in the builder</Button>
              {mayTakeBack(w) && (
                <Button
                  onClick={() => {
                    setProblem(null);
                    setAsked(w);
                  }}
                >
                  Take it back
                </Button>
              )}
            </div>
          </li>
        ))}
      </ul>
      <Dialog
        open={asked !== null}
        onOpenChange={(next) => !next && setAsked(null)}
        title={`Take back “${asked?.about?.name ?? UNNAMED}”?`}
        description="It stays in the study for the runs already made, and nobody can run it again. You can’t undo it."
        actions={
          <>
            <DialogClose>
              <Button>Keep it</Button>
            </DialogClose>
            <Button variant="danger" disabled={working} onClick={() => void takeBack()}>
              Take it back
            </Button>
          </>
        }
      >
        {problem && (
          <p role="alert" className="m-0 text-sm text-bad">
            {problem}
          </p>
        )}
      </Dialog>
    </Card>
  );
}
