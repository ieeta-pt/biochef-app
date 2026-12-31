import { useEffect, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { nodeLetter, sizeText } from '../../core/siteData';
import { firstType, orderTools, toolsThatTake, typesInCatalogue } from '../../core/tools';
import type { Template } from '../../core/workflow/templates';
import type { SiteList } from '../../services/siteList';
import { focusRing } from '../../ui/focus';
import { NodeMark } from '../../ui/NodeMark';
import { TypeTag } from '../../ui/TypeTag';
import { ExpiredNotice } from './NodesTab';
import { useCatalogue } from '../../services/useCatalogue';
import { settings } from '../../services/settings';
import { loadTemplates } from '../../services/templates';
import { linkAsButton } from '../../ui/Button';
import { usePageTitle } from '../../ui/pageTitle';

// The tools shown before the link to all of them.
const FIRST = 5;
const ASK_FOR_A_TOOL = 'https://github.com/ieeta-pt/biochef-recipes/issues/new';
const link = `rounded-sm font-sans font-medium text-action-dark underline underline-offset-3 hover:text-deep ${focusRing}`;
const tag = 'box-border inline-flex h-[22px] items-center rounded-md bg-line-soft px-2 text-xs leading-[22px] text-soft whitespace-nowrap';
const box = 'box-border flex min-w-0 flex-col gap-2 rounded-2xl bg-rail p-[18px]';

// "VCF", or "VCF and 4 more", with the type most tools use first.
function givesWords(gives: string[], order: string[]): string {
  const { type, more } = firstType(gives, null, order)!;
  return more > 0 ? `${type} and ${more} more` : type;
}

function ToolsForType({ type, catalogue, retry }: { type: string } & ReturnType<typeof useCatalogue>) {
  if (catalogue.state === 'loading') return <p className="m-0 text-sm leading-5 text-soft">Counting the tools that take {type}…</p>;
  if (catalogue.state !== 'ready') {
    return (
      <p role="alert" className="m-0 text-sm leading-5 text-soft">
        The list of tools could not be loaded, so they are not counted.{' '}
        <button type="button" onClick={retry} className={`cursor-pointer border-0 bg-transparent p-0 text-sm ${link}`}>Try again</button>
      </p>
    );
  }
  const takes = orderTools(toolsThatTake(catalogue.tools, type));
  const count = takes.length;
  if (count === 0) {
    return (
      <p className="m-0 text-sm leading-5">
        No tool takes this type yet.{' '}
        <a href={ASK_FOR_A_TOOL} target="_blank" rel="noreferrer" className={link}>
          Ask for one<span className="sr-only"> (opens in a new tab)</span>
        </a>
      </p>
    );
  }
  const search = `?takes=${encodeURIComponent(type)}`;
  const types = typesInCatalogue(catalogue.tools);
  return (
    <>
      <p className="m-0 text-sm leading-5">
        {count.toLocaleString('en-US')} {count === 1 ? 'tool takes' : 'tools take'} {type}.
        {count > FIRST && <> <Link to={{ pathname: '/explore/tools', search }} className={link}>See them all</Link></>}
      </p>
      <ul className="m-0 flex list-none flex-col p-0">
        {takes.slice(0, FIRST).map((tool) => (
          <li key={tool.id ?? tool.name} className="flex flex-wrap items-baseline justify-between gap-x-3 border-0 border-t border-solid border-line-soft py-1.5 text-sm leading-5">
            <Link to={{ pathname: `/explore/tools/${encodeURIComponent(tool.id ?? '')}`, search }} className={link}>{tool.name}</Link>
            {tool.outputTypes && tool.outputTypes.length > 0 && <span className="text-[13px] leading-[18px] text-soft">gives {givesWords(tool.outputTypes, types)}</span>}
          </li>
        ))}
      </ul>
    </>
  );
}

// The templates that take the type. Without the list of them there is nothing to say.
function TemplatesForType({ type }: { type: string }) {
  const [templates, setTemplates] = useState<Template[]>([]);
  useEffect(() => {
    let live = true;
    loadTemplates().then(
      (all) => live && setTemplates(all.filter((template) => template.takes.includes(type))),
      (error: unknown) => console.warn('The templates were not read', error),
    );
    return () => {
      live = false;
    };
  }, [type]);
  if (templates.length === 0) return null;
  return (
    <div className="flex flex-col gap-1">
      <h4 className="m-0 text-sm leading-5 font-semibold">Templates that take it</h4>
      <ul className="m-0 flex list-none flex-col gap-1 p-0 text-sm leading-5">
        {templates.map((template) => (
          <li key={template.file}><Link to={{ pathname: '/build', search: `?template=${encodeURIComponent(template.file)}` }} className={link}>{template.name}</Link></li>
        ))}
      </ul>
    </div>
  );
}

export function DatasetView({ list, expired, node: nodeName, id }: { list: SiteList; expired: boolean; node: string; id: string }) {
  const location = useLocation();
  const back = { pathname: '/explore/data', search: location.search };
  // The list puts the focus back on the dataset that was opened.
  const backState = { opened: `${nodeName}\n${id}` };
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), [nodeName, id]);
  const index = list.nodes.findIndex((candidate) => candidate.node === nodeName);
  const node = list.nodes[index];
  const dataset = node?.datasets.find((candidate) => candidate.id === id);
  usePageTitle(dataset?.title);
  const { catalogue, retry } = useCatalogue();
  // Nothing can be built from a type that no tool takes.
  const starts = dataset?.data_type !== undefined && !(catalogue.state === 'ready' && toolsThatTake(catalogue.tools, dataset.data_type).length === 0);

  const crumbs = (
    <nav aria-label="Where you are" className="mb-3 flex flex-wrap items-center gap-2 text-sm leading-5">
      <Link to={back} state={backState} className={link}>All nodes</Link>
      {node && (
        <>
          <span aria-hidden="true" className="text-faint">/</span>
          <span className="inline-flex items-center gap-1.5">
            <NodeMark index={index} letter={nodeLetter(node.node)} name={node.node} nameShown size="small" />
            {node.node}
          </span>
        </>
      )}
    </nav>
  );

  if (!dataset) {
    return (
      <>
        {crumbs}
        <h2 ref={heading} tabIndex={-1} className="m-0 text-[22px] leading-[30px] font-semibold outline-none">This dataset is not in the list of nodes</h2>
        <p className="m-0 mt-1 text-[15px] leading-[22px] text-soft">
          {node ? `${node.node} no longer publishes it.` : `${nodeName} is not in the list of nodes.`} The list may have changed since the link was made.
        </p>
      </>
    );
  }

  return (
    <>
      {expired && <ExpiredNotice expiresAt={list.expires_at} />}
      {crumbs}
      <h2 ref={heading} tabIndex={-1} className="m-0 text-[22px] leading-[30px] font-semibold break-words outline-none">{dataset.title}</h2>
      {dataset.description && <p className="m-0 mt-1 max-w-[80ch] text-[15px] leading-[22px] break-words text-soft">{dataset.description}</p>}
      <p className="m-0 mt-1 text-sm leading-5 break-words text-muted">
        {node.node} published {dataset.description ? 'this description' : 'it without a description'}. The data stays in the node.
      </p>
      <p className="m-0 mt-2.5 flex flex-wrap items-center gap-1.5">
        {dataset.data_type ? <TypeTag type={dataset.data_type} /> : <span className={tag}>Type not given</span>}
        {dataset.references?.map((reference) => <span key={reference} className={tag}>{reference}</span>)}
        {dataset.size && <span className={tag}>{sizeText(dataset.size)}</span>}
      </p>
      {(starts || (settings().studies && !expired)) && (
        <p className="m-0 mt-3 flex flex-wrap gap-2">
          {starts && (
            <Link to="/build" state={{ startFrom: { type: dataset.data_type, title: dataset.title, node: node.node } }} className={linkAsButton('primary')}>
              Start from this data
            </Link>
          )}
          {settings().studies && !expired && (
            <Link to={{ pathname: '/studies/new', search: `?${new URLSearchParams({ node: node.node, dataset: dataset.id })}` }} className={linkAsButton()}>
              Use it in a study
            </Link>
          )}
        </p>
      )}

      <div className="mt-5 grid grid-cols-[repeat(auto-fill,minmax(min(100%,320px),1fr))] items-start gap-4">
        {dataset.use_conditions && dataset.use_conditions.length > 0 && (
          <section aria-labelledby="dataset-use" className={box}>
            <h3 id="dataset-use" className="m-0 text-[15px] leading-[22px] font-semibold">How you may use it</h3>
            <ul className="m-0 flex list-none flex-col gap-2 p-0">
              {dataset.use_conditions.map((condition) => (
                <li key={`${condition.label}\n${condition.code ?? ''}`}>
                  <span className="block text-[15px] leading-[22px] font-semibold break-words">{condition.label}</span>
                  {condition.code && <span className="block font-mono text-xs leading-[18px] break-words text-soft">{condition.code}</span>}
                </li>
              ))}
            </ul>
          </section>
        )}
        <section aria-labelledby="dataset-type" className={box}>
          <h3 id="dataset-type" className="m-0 text-[15px] leading-[22px] font-semibold">What runs on it</h3>
          {dataset.data_type ? (
            <>
              <p className="m-0 text-sm leading-5">{node.node} gave this type.</p>
              <ToolsForType type={dataset.data_type} catalogue={catalogue} retry={retry} />
              <TemplatesForType type={dataset.data_type} />
            </>
          ) : (
            <p className="m-0 text-sm leading-5 text-soft">Type not given</p>
          )}
        </section>
      </div>
    </>
  );
}
