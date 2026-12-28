import type { News } from '../../core/studyNews';
import { nodeLetter } from '../../core/siteData';
import type { ReadList } from '../../services/siteList';
import { Button } from '../../ui/Button';
import { NodeMark } from '../../ui/NodeMark';
import { SIGN_IN_AGAIN } from './again';
import type { Again, Wrong } from './again';
import { timeText } from './useLive';

const DOTS: Record<News['tone'], string> = { ended: 'bg-faint', waiting: 'bg-warn-dot', problem: 'bg-bad-dot', good: 'bg-ok-dot' };

export function NewsLine({ news }: { news: News }) {
  return (
    <span className={`flex items-baseline gap-2 text-sm leading-5 ${news.tone === 'problem' ? 'text-bad' : 'text-soft'}`}>
      <i aria-hidden="true" className={`relative top-[-1px] size-2 shrink-0 rounded-full ${DOTS[news.tone]}`} />
      <span className="min-w-0 break-words">{news.text}</span>
    </span>
  );
}

// The colour of a node comes from where it is in the list of nodes, the same as in Explore.
export function NodeMarks({ nodes, list }: { nodes: string[]; list: ReadList }) {
  return (
    <span className="flex flex-wrap gap-1.5">
      {nodes.map((node) => (
        <NodeMark key={node} index={list.list.nodes.findIndex((n) => n.node === node)} letter={nodeLetter(node)} name={node} size="small" />
      ))}
    </span>
  );
}

export function NotUpdated({ since, problem, again }: { since: Date; problem: string; again: Again }) {
  return (
    <div role="status" className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg bg-warn-bg px-3 py-2 text-sm leading-5 text-warn">
      <span className="font-semibold">Not updated since {timeText(since)}</span>
      <span className="min-w-0 grow break-words">{problem}</span>
      <Button onClick={again.go}>{again.label}</Button>
    </div>
  );
}

// Beside the button that did not work, with the one that signs in when the session ended.
export function WrongLine({ wrong }: { wrong: Wrong | null }) {
  if (!wrong) return null;
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
      <p role="alert" className="m-0 min-w-0 text-sm leading-5 font-semibold break-words text-bad">{wrong.text}</p>
      {wrong.login && <Button onClick={SIGN_IN_AGAIN.go}>{SIGN_IN_AGAIN.label}</Button>}
    </div>
  );
}
