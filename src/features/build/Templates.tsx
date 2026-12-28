import { X } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { typesGiven } from '../../core/workflow/connections';
import type { WorkflowFile } from '../../core/workflow/file';
import { DRAWN_HEIGHT, drawingOf, templateRows, type Template } from '../../core/workflow/templates';
import { loadTemplate, loadTemplates } from '../../services/templates';
import { workflowRules } from '../../services/workflowRules';
import { Button } from '../../ui/Button';
import { focusRing } from '../../ui/focus';
import { Input } from '../../ui/Input';
import { Problem } from '../../ui/Problem';
import { Spinner } from '../../ui/Spinner';
import { TypeTag } from '../../ui/TypeTag';
import { message } from './useWorkflow';

type Loaded<T> = { state: 'loading' } | { state: 'ready'; value: T } | { state: 'failed'; reason: string };

function useLoaded<T>(load: (() => Promise<T>) | null): [Loaded<T> | null, () => void] {
  const [loaded, setLoaded] = useState<Loaded<T> | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!load) return setLoaded(null);
    let live = true;
    setLoaded({ state: 'loading' });
    load().then(
      (value) => live && setLoaded({ state: 'ready', value }),
      (error: unknown) => live && setLoaded({ state: 'failed', reason: message(error) }),
    );
    return () => {
      live = false;
    };
  }, [load, attempt]);
  return [loaded, useCallback(() => setAttempt((n) => n + 1), [])];
}

const DRAWING_WIDTH = 232;
// A phone has the width of the screen, less the margins of the page and of the card.
const PHONE_DRAWING_WIDTH = 326;

// The blocks of a template and their links, without putting it on the canvas.
function TemplateDrawing({ workflow, width }: { workflow: WorkflowFile; width: number }) {
  const drawing = drawingOf(workflow, width);
  return (
    <div className="relative" style={{ width: drawing.width, height: drawing.height }} role="img" aria-label={`${drawing.blocks.length} blocks: ${drawing.blocks.map((block) => block.node.data.label).join(', ')}`}>
      <svg aria-hidden="true" width={drawing.width} height={drawing.height} className="absolute inset-0 text-faint">
        {drawing.lines.map((line, index) => (
          <line key={index} x1={line.from.x} y1={line.from.y} x2={line.to.x} y2={line.to.y} stroke="currentColor" strokeWidth={1.2} />
        ))}
      </svg>
      {drawing.blocks.map(({ id, node, x, y, width }) => (
        <div key={id} title={node.data.label} className="absolute box-border flex flex-col items-center justify-center overflow-hidden rounded-lg border border-solid border-line bg-white px-1.5 text-center" style={{ left: x, top: y, width, height: DRAWN_HEIGHT }}>
          <span className="w-full truncate text-xs leading-4 font-semibold">{node.data.label}</span>
          <span className="w-full truncate text-[11px] leading-[14px] text-muted">{node.type === 'inputWorkflowNode' ? (typesGiven(node, workflowRules)[0] ?? 'Data') : 'In your browser'}</span>
        </div>
      ))}
    </div>
  );
}

interface PreviewProps {
  template: Template;
  phone: boolean;
  chosen: boolean;
  onPut: () => void;
  onOther: () => void;
}

function Preview({ template, phone, chosen, onPut, onOther }: PreviewProps) {
  const load = useCallback(() => loadTemplate(template), [template]);
  const [workflow, retry] = useLoaded(load);
  const blocks = workflow?.state === 'ready' ? workflow.value.nodes.length : null;
  return (
    <>
      <h3 className="m-0 mb-1 text-[15px] leading-5 font-semibold narrow:text-lg narrow:leading-6">{template.name}</h3>
      <p className="m-0 mb-1.5 text-[13px] leading-[18px] text-soft narrow:text-[15px] narrow:leading-[22px]">{template.sentence}</p>
      <p className="m-0 mb-3 text-xs leading-4 text-muted">
        Takes {template.takes.join(' and ')}
        {blocks !== null && `, ${blocks} blocks`}
      </p>
      {workflow?.state === 'ready' && <TemplateDrawing workflow={workflow.value} width={phone ? Math.min(PHONE_DRAWING_WIDTH, window.innerWidth - 64) : DRAWING_WIDTH} />}
      {workflow?.state === 'loading' && <Spinner label="Loading the template" />}
      {workflow?.state === 'failed' && <Problem title="This template could not be loaded." detail={workflow.reason} retry={retry} />}
      {chosen ? (
        <div className="mt-3.5 flex flex-wrap gap-2 [&>button]:min-h-12 [&>button]:flex-[1_1_100%] [&>button]:text-base">
          <Button variant="primary" disabled={workflow?.state !== 'ready'} onClick={onPut}>
            Put it on the canvas
          </Button>
          <Button onClick={onOther}>Choose another</Button>
        </div>
      ) : (
        <p className="m-0 mt-3 text-[13px] leading-[18px] text-muted">Click it to choose it.</p>
      )}
    </>
  );
}

interface TemplatesProps {
  phone: boolean;
  // The types of the data already on the canvas.
  canvasTypes: string[];
  chosen: string | null;
  choose: (file: string | null) => void;
  onPut: (template: Template) => void;
  onClose: () => void;
}

// The templates over the canvas, with a search, and the drawing of the one pointed at or chosen.
// On a phone choosing one swaps the list for its drawing.
export function Templates({ phone, canvasTypes, chosen, choose, onPut, onClose }: TemplatesProps) {
  const [index, retry] = useLoaded(loadTemplates);
  const [query, setQuery] = useState('');
  const [pointed, setPointed] = useState<string | null>(null);
  const ready = index?.state === 'ready';
  useEffect(() => {
    if (!ready || chosen) return;
    // On a phone the keyboard would cover the list.
    document.getElementById(phone ? 'close-templates' : 'template-search')?.focus();
  }, [ready, chosen, phone]);
  const all = index?.state === 'ready' ? index.value : [];
  const shown = all.find((template) => template.file === (chosen ?? pointed));
  const rows = templateRows(all, canvasTypes, query);
  const preview = shown && <Preview template={shown} phone={phone} chosen={shown.file === chosen} onPut={() => onPut(shown)} onOther={() => choose(null)} />;
  const place = phone ? 'fixed inset-0 z-[41] overflow-y-auto px-4 pt-3 pb-[calc(16px+env(safe-area-inset-bottom))]' : 'absolute inset-0 z-[13] px-5 pt-4 pb-3.5';

  return (
    <div role="dialog" aria-labelledby="templates-title" onKeyDown={(event) => !phone && event.key === 'Escape' && onClose()} className={`box-border flex flex-col gap-2.5 bg-white font-sans text-ink ${place}`}>
      <div className="flex items-center gap-3">
        <h2 id="templates-title" className="m-0 text-xl leading-7 font-semibold">Templates</h2>
        {index?.state === 'ready' && <span className="text-[13px] text-muted">{all.length} templates</span>}
        <button id="close-templates" type="button" aria-label="Close" onClick={onClose} className={`-mr-2 ml-auto inline-flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-lg border-0 bg-transparent text-soft hover:bg-hover ${focusRing}`}>
          <X aria-hidden="true" size={20} />
        </button>
      </div>
      {index?.state === 'loading' && <Spinner label="Loading the templates" />}
      {index?.state === 'failed' && <Problem title="The templates could not be loaded." detail={index.reason} retry={retry} />}
      {index?.state === 'ready' && (
        <>
          <label className="sr-only" htmlFor="template-search">Search the templates</label>
          <Input id="template-search" type="search" placeholder={`Search the ${all.length} templates`} value={query} onChange={(event) => setQuery(event.target.value)} />
          {phone && chosen && shown ? (
            <section className="rounded-xl bg-rail px-4 py-3.5">{preview}</section>
          ) : (
            <div className="grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)_264px] gap-5 narrow:grid-cols-1">
              <ul className="m-0 flex min-w-0 list-none flex-col gap-1 overflow-y-auto p-0" onMouseLeave={() => setPointed(null)}>
                {rows.length === 0 && <li className="pl-3 text-sm text-muted">Nothing matches “{query.trim()}”.</li>}
                {rows.map((row) =>
                  row.kind === 'head' ? (
                    <li key={`head-${row.text}`} className="mt-1.5 mb-0.5 pl-3 text-xs leading-4 font-semibold text-soft">{row.text}</li>
                  ) : (
                    <li key={row.template.file}>
                      <button
                        type="button"
                        aria-pressed={row.template.file === chosen}
                        onMouseEnter={() => setPointed(row.template.file)}
                        onFocus={() => setPointed(row.template.file)}
                        onClick={() => choose(row.template.file)}
                        className={`m-0 box-border flex min-h-12 w-full cursor-pointer items-center gap-2.5 rounded-[10px] border border-solid px-3 py-1 text-left font-sans text-xs leading-4 text-ink ${row.template.file === chosen ? 'border-action bg-tint' : 'border-transparent bg-white hover:border-tint-strong hover:bg-rail'} ${focusRing}`}
                      >
                        <span className="min-w-0 flex-auto">
                          <b className="block truncate text-sm leading-[18px] font-semibold">{row.template.name}</b>
                          <span className="block truncate text-muted">{row.template.sentence}</span>
                        </span>
                        <span className="shrink-0 whitespace-nowrap text-muted narrow:hidden">In your browser</span>
                        <span className="flex shrink-0 gap-1">
                          {row.template.takes.map((type) => (
                            <TypeTag key={type} type={type} />
                          ))}
                        </span>
                      </button>
                    </li>
                  ),
                )}
              </ul>
              {!phone && (
                <section aria-label="The template's blocks" className="min-w-0 overflow-y-auto rounded-xl bg-rail px-4 py-3.5">
                  {preview ?? <p className="m-0 text-[13px] leading-[18px] text-muted">Point at a template to see its blocks.</p>}
                </section>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
}
