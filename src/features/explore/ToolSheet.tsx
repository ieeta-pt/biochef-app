import { ArrowLeft, ArrowRight, ChevronDown, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { toolsThatFit } from '../../core/tools';
import type { Template } from '../../core/workflow/templates';
import { examplesFor } from '../../core/workflow/tryTool';
import { lacksOf, startingValues } from '../../core/workflow/parameters';
import { listed } from '../../core/workflow/notices';
import { NOT_WITH_EXAMPLES } from '../../core/notWithExamples';
import { getTool, loadTool } from '../../services/registry/catalog';
import { workflowRules } from '../../services/workflowRules';
import type { Tool } from '../../services/registry/types';
import { templatesUsing } from '../../services/templates';
import { Button } from '../../ui/Button';
import { focusRing } from '../../ui/focus';
import { Spinner } from '../../ui/Spinner';
import { usePageTitle } from '../../ui/pageTitle';
import { TypeTag } from '../../ui/TypeTag';
import { getTypeExampleInput } from '../../core/types/typeDefinitions';

type Bundle = { state: 'loading' } | { state: 'ready'; tool: Tool } | { state: 'failed'; reason: string };

const linkButton = `inline-flex min-h-11 items-center justify-center rounded-lg border border-solid px-[18px] font-sans text-[15px] leading-5 font-medium no-underline ${focusRing}`;

export function Types({ label, types }: { label: string; types: string[] }) {
  return (
    <span className="flex flex-wrap items-center gap-1">
      <span className="sr-only">{label}</span>
      {types.length === 0 && <span className="text-xs text-muted">nothing</span>}
      {types.map((type) => (
        <TypeTag key={type} type={type} />
      ))}
    </span>
  );
}

function useBundle(name: string): [Bundle, () => void] {
  const [bundle, setBundle] = useState<Bundle>({ state: 'loading' });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let current = true;
    setBundle({ state: 'loading' });
    const fail = (reason: string) => current && setBundle({ state: 'failed', reason });
    loadTool(name).then(
      (loaded) => {
        const tool = getTool(name);
        if (loaded && tool) current && setBundle({ state: 'ready', tool });
        else fail('The registry did not send it.');
      },
      (error: unknown) => fail(error instanceof Error ? error.message : String(error)),
    );
    return () => {
      current = false;
    };
  }, [name, attempt]);
  return [bundle, () => setAttempt((n) => n + 1)];
}

function Parameters({ bundle, retry }: { bundle: Bundle; retry: () => void }) {
  const [open, setOpen] = useState(false);
  if (bundle.state === 'loading') return <Spinner size="small" label="Loading its parameters" />;
  if (bundle.state === 'failed') {
    return (
      <div role="alert" className="flex flex-col items-start gap-2 text-sm leading-5 text-bad">
        <p className="m-0">Its parameters could not be loaded. {bundle.reason}</p>
        <Button onClick={retry}>Try again</Button>
      </div>
    );
  }
  const shown = (bundle.tool.parameters ?? []).filter((parameter) => !parameter.hidden);
  return (
    <section className="border-0 border-b border-solid border-line">
      <h3 className="m-0">
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
          className={`flex min-h-11 w-full cursor-pointer items-center gap-2 border-0 bg-transparent p-0 text-left font-sans text-sm font-semibold text-ink ${focusRing}`}
        >
          Parameters <span className="font-normal text-muted">{shown.length}</span>
          <ChevronDown aria-hidden="true" size={18} className={`ml-auto text-faint ${open ? 'rotate-180' : ''}`} />
        </button>
      </h3>
      {open &&
        (shown.length === 0 ? (
          <p className="m-0 pb-3 text-sm text-soft">It has no parameters to set.</p>
        ) : (
          <ul className="m-0 list-none p-0 pb-2">
            {shown.map((parameter) => (
              <li key={parameter.name} className="grid grid-cols-[1fr_auto_auto] gap-3 border-0 border-t border-solid border-line-soft py-2 text-sm leading-5">
                <span className="font-medium break-words">
                  {parameter.name}
                  {parameter.required && <span className="font-normal text-muted">, required</span>}
                </span>
                <span className="font-mono text-[13px] text-soft">{parameter.flag}</span>
                <span className="text-[13px] text-muted">{parameter.type}</span>
              </li>
            ))}
          </ul>
        ))}
    </section>
  );
}

// The steps that take what it gives, by the rule that lets the builder connect them.
function ComesAfter({ tool, tools }: { tool: Tool; tools: Tool[] }) {
  const [open, setOpen] = useState(false);
  const location = useLocation();
  const after = toolsThatFit(tools, tool.outputTypes ?? [], workflowRules.isBinaryType);
  return (
    <section className="border-0 border-b border-solid border-line">
      <h3 className="m-0">
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
          className={`flex min-h-11 w-full cursor-pointer items-center gap-2 border-0 bg-transparent p-0 text-left font-sans text-sm font-semibold text-ink ${focusRing}`}
        >
          What can come after <span className="font-normal text-muted">{after.length}</span>
          <ChevronDown aria-hidden="true" size={18} className={`ml-auto text-faint ${open ? 'rotate-180' : ''}`} />
        </button>
      </h3>
      {open &&
        (after.length === 0 ? (
          <p className="m-0 pb-3 text-sm text-soft">No step takes what it gives.</p>
        ) : (
          <ul className="m-0 list-none p-0 pb-2">
            {after.map((next) => (
              <li key={next.name} className="border-0 border-t border-solid border-line-soft py-1.5 text-sm leading-5">
                <Link to={{ pathname: `/explore/tools/${encodeURIComponent(next.id ?? '')}`, search: location.search }} className={`rounded-sm font-medium text-action-dark underline-offset-3 hover:underline ${focusRing}`}>
                  {next.name}
                </Link>
              </li>
            ))}
          </ul>
        ))}
    </section>
  );
}

// The templates with a step that uses it.
function InTemplates({ tool }: { tool: Tool }) {
  const [open, setOpen] = useState(false);
  const [found, setFound] = useState<Template[] | string | null>(null);
  useEffect(() => {
    let live = true;
    setFound(null);
    templatesUsing(tool.name).then(
      (templates) => live && setFound(templates),
      (error: unknown) => live && setFound(error instanceof Error ? error.message : String(error)),
    );
    return () => {
      live = false;
    };
  }, [tool.name]);
  return (
    <section className="border-0 border-b border-solid border-line">
      <h3 className="m-0">
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
          className={`flex min-h-11 w-full cursor-pointer items-center gap-2 border-0 bg-transparent p-0 text-left font-sans text-sm font-semibold text-ink ${focusRing}`}
        >
          In templates {Array.isArray(found) && <span className="font-normal text-muted">{found.length}</span>}
          <ChevronDown aria-hidden="true" size={18} className={`ml-auto text-faint ${open ? 'rotate-180' : ''}`} />
        </button>
      </h3>
      {open &&
        (found === null ? (
          <p className="m-0 pb-3 text-sm text-soft">Looking in the templates…</p>
        ) : typeof found === 'string' ? (
          <p role="alert" className="m-0 pb-3 text-sm text-soft">The templates could not be loaded. {found}</p>
        ) : found.length === 0 ? (
          <p className="m-0 pb-3 text-sm text-soft">No template uses it yet.</p>
        ) : (
          <ul className="m-0 list-none p-0 pb-2">
            {found.map((template) => (
              <li key={template.file} className="flex items-baseline gap-2 border-0 border-t border-solid border-line-soft py-1.5 text-sm leading-5">
                <Link to={`/build?template=${encodeURIComponent(template.file)}`} className={`rounded-sm font-medium text-action-dark underline-offset-3 hover:underline ${focusRing}`}>
                  {template.name}
                </Link>
                <span className="ml-auto text-muted">takes {template.takes.join(' and ')}</span>
              </li>
            ))}
          </ul>
        ))}
    </section>
  );
}

interface ToolSheetProps {
  // The address asked for an id the catalogue does not have.
  id: string;
  tool: Tool | undefined;
  // The catalogue, for what can come after it.
  tools: Tool[];
  onClose: () => void;
  // Over the list, or the whole screen, instead of beside it.
  floating: boolean;
}

export function ToolSheet({ id, tool, tools, onClose, floating }: ToolSheetProps) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), [id]);
  usePageTitle(tool?.name);

  return (
    <aside
      aria-labelledby="tool-sheet-title"
      onKeyDown={(event) => event.key === 'Escape' && onClose()}
      className={
        floating
          ? 'fixed inset-y-0 right-0 z-30 box-border w-full overflow-y-auto bg-white p-5 shadow-[0_12px_32px_rgba(23,28,27,.24)] sm:w-[560px] sm:p-6'
          : 'sticky top-4 box-border max-h-[calc(var(--page-height,100vh)-32px)] self-start overflow-y-auto rounded-2xl bg-rail p-6'
      }
    >
      <div className="flex items-start gap-2">
        {floating && (
          <button type="button" onClick={onClose} aria-label="Back to the list" className={`-ml-2 inline-flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-lg border-0 bg-transparent text-soft hover:bg-hover sm:hidden ${focusRing}`}>
            <ArrowLeft aria-hidden="true" size={20} />
          </button>
        )}
        <h2 id="tool-sheet-title" ref={heading} tabIndex={-1} className="m-0 min-w-0 grow pt-2 text-xl leading-7 font-semibold break-words outline-none">
          {tool ? tool.name : 'This tool is not in the catalogue'}
        </h2>
        <button type="button" onClick={onClose} aria-label="Close" className={`-mr-2 inline-flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-lg border-0 bg-transparent text-soft hover:bg-hover ${floating ? 'max-sm:hidden' : ''} ${focusRing}`}>
          <X aria-hidden="true" size={20} />
        </button>
      </div>
      {!tool ? (
        <p className="m-0 mt-2 text-[15px] leading-[22px] text-soft">There is no tool called "{id}" in the catalogue.</p>
      ) : (
        <ToolFacts tool={tool} tools={tools} />
      )}
    </aside>
  );
}

function ToolFacts({ tool, tools }: { tool: Tool; tools: Tool[] }) {
  const [bundle, retry] = useBundle(tool.name);
  // An older development index has no versions, and the bundle does.
  const { version } = bundle.state === 'ready' ? bundle.tool : tool;
  // It can be tried when each of its inputs has example data, which the bundle tells, the example
  // suits it, and it runs with the values it starts with.
  const ready = bundle.state === 'ready' ? bundle.tool : null;
  const withExamples = ready !== null && !NOT_WITH_EXAMPLES.has(tool.id ?? '') && examplesFor(ready.io?.inputs ?? [], (type) => getTypeExampleInput(type) as string) !== null;
  const lacks = ready ? lacksOf(ready, startingValues(ready)).map((lack) => lack.parameter) : [];
  const tryable = withExamples && lacks.length === 0;
  const id = encodeURIComponent(tool.id ?? '');
  return (
    <>
      <p className="m-0 font-mono text-[13px] leading-5 text-muted">{tool.id}</p>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <Types label="Takes" types={tool.inputTypes ?? []} />
        <ArrowRight aria-hidden="true" size={14} className="text-faint" />
        <Types label="Gives" types={tool.outputTypes ?? []} />
      </div>
      <p className="m-0 mt-4 text-[15px] leading-[22px] whitespace-pre-line text-ink">{tool.description}</p>
      <dl className="m-0 mt-4 grid grid-cols-[auto_1fr] gap-x-6 border-0 border-t border-solid border-line pt-4 text-sm leading-5">
        <dt className="text-muted">Version</dt>
        <dd className="m-0">
          {version && `${version}, `}{tool.localDevelopment ? 'not signed' : 'signed'}
        </dd>
      </dl>
      <div className="mt-4 mb-4 flex flex-wrap gap-2">
        <Link to={`/build?tool=${id}`} className={`${linkButton} border-action bg-action text-white hover:bg-action-dark`}>
          Use in a workflow
        </Link>
        {tryable && (
          <Link to={`/build?tool=${id}&try=1`} className={`${linkButton} border-line bg-white text-ink hover:bg-hover`}>
            Try it in the browser
          </Link>
        )}
      </div>
      {withExamples && lacks.length > 0 && (
        <p className="m-0 mb-4 text-sm leading-5 text-soft">To try it, use it in a workflow and give it a value for {listed(lacks, lacks.length)}.</p>
      )}
      <Parameters bundle={bundle} retry={retry} />
      <ComesAfter tool={tool} tools={tools} />
      <InTemplates tool={tool} />
    </>
  );
}
