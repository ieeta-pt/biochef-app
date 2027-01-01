import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { NeedsLogin } from '../../services/http';
import { startLogin } from '../../services/login/login';
import { sendNewKeys, studiesWithOtherKeys } from '../../services/newKeys';
import type { OtherKeys } from '../../services/newKeys';
import { Button } from '../../ui/Button';
import { focusRing } from '../../ui/focus';

type Wrong = { text: string; login: boolean };
const wrongOf = (error: unknown): Wrong => ({ text: error instanceof Error ? error.message : String(error), login: error instanceof NeedsLogin });

const NotRead = ({ text, children }: { text: string; children: ReactNode }) => (
  <div role="alert" className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-2 text-sm leading-5 text-soft">
    <span className="min-w-0 break-words">{text}</span>
    {children}
  </div>
);

// The studies that have other keys for this person than the ones in this browser, with the way to send
// them these, and under them what was not read. Nothing shows while every study has these.
export function StudiesKeys() {
  const [{ other: studies, unread }, setRead] = useState<{ other: OtherKeys[]; unread: string[] }>({ other: [], unread: [] });
  const [failed, setFailed] = useState<Wrong | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [sent, setSent] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState<string | null>(null);
  const [wrong, setWrong] = useState<(Wrong & { id: string }) | null>(null);

  useEffect(() => {
    let live = true;
    studiesWithOtherKeys().then(
      (found) => {
        if (!live) return;
        setRead(found);
        setFailed(null);
      },
      (error: unknown) => live && setFailed(wrongOf(error)),
    );
    return () => {
      live = false;
    };
  }, [attempt]);

  const send = async ({ id }: OtherKeys) => {
    setBusy(id);
    setWrong(null);
    try {
      if (await sendNewKeys(id)) setSent((last) => new Set(last).add(id));
    } catch (error) {
      setWrong({ id, ...wrongOf(error) });
    } finally {
      setBusy(null);
    }
  };
  const signIn = <Button onClick={() => void startLogin().catch((error: unknown) => setFailed(wrongOf(error)))}>Sign in again</Button>;
  const tryAgain = <Button onClick={() => setAttempt((n) => n + 1)}>Try again</Button>;

  if (failed) return <NotRead text={`Whether your studies have these keys was not read. ${failed.text}`}>{failed.login ? signIn : tryAgain}</NotRead>;
  const rest = unread.length > 0 && <NotRead text={unread.length === 1 ? `Whether ${unread[0]} has these keys was not read.` : `Whether ${unread.length} of your studies have these keys was not read.`}>{tryAgain}</NotRead>;
  if (!studies.length) return rest || null;
  const by = (study: OtherKeys) => study.by ?? 'Whoever created it';
  return (
    <>
      <section aria-labelledby="other-keys" className="mb-3 box-border flex flex-col gap-2 rounded-[10px] bg-warn-bg px-3.5 py-3 text-sm leading-5 text-[#5c3a04]">
        <h3 id="other-keys" className="m-0 text-sm leading-5 font-semibold">{studies.length === 1 ? 'A study has other keys for you' : `${studies.length} studies have other keys for you`}</h3>
        <p className="m-0">
          If you have the copy of the keys you used there, bring them from it, and nothing changes in the study. To go on with these instead, send them. Whoever created the study confirms by your key code that it is you, and signs a new version, that every member signs and each node approves again. Until you are confirmed, you only see what the study is for.
        </p>
        <ul className="m-0 list-none p-0">
          {studies.map((study) => (
            <li key={study.id} className="flex flex-wrap items-center gap-x-3 gap-y-1.5 border-0 border-t border-solid border-[#e8d3ab] py-2 last:pb-0">
              <span className="flex min-w-0 flex-1 basis-[220px] flex-col">
                <Link to={`/studies/${encodeURIComponent(study.id)}`} className={`self-start rounded-sm font-semibold break-words text-ink underline underline-offset-3 ${focusRing}`}>{study.name}</Link>
                <span className="break-words">
                  {study.created
                    ? 'You created it, so it keeps the keys it has. Bring them from your copy, or make a new study.'
                    : sent.has(study.id)
                      ? `Sent. ${by(study)} asks you for your key code, by phone or message.`
                      : `${by(study)}${study.by ? ' created it' : ' confirms you'}`}
                </span>
              </span>
              {!study.created && !sent.has(study.id) && <Button busy={busy === study.id} disabled={busy !== null} onClick={() => void send(study)}>Send these keys</Button>}
              {wrong?.id === study.id && (
                <span role="alert" className="flex basis-full flex-wrap items-center gap-3 font-semibold text-bad">
                  {wrong.text}
                  {wrong.login && signIn}
                </span>
              )}
            </li>
          ))}
        </ul>
      </section>
      {rest}
    </>
  );
}
