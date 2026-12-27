import { sizeText } from '../core/siteData';
import type { DatasetDescription } from '../core/siteData';
import { focusRing } from './focus';
import { TypeTag } from './TypeTag';

const tag = 'box-border inline-flex h-[22px] items-center rounded-md bg-line-soft px-2 text-xs leading-[22px] text-soft whitespace-nowrap';

// One dataset, as its node describes it. What the node left out is not shown, except the type.
export function DatasetCard({ dataset, onOpen }: { dataset: DatasetDescription; onOpen?: () => void }) {
  const body = (
    <>
      <span className="block text-[15px] leading-[22px] font-semibold break-words text-ink">{dataset.title}</span>
      {dataset.description && <span className="mt-0.5 block truncate text-[13px] leading-5 text-soft">{dataset.description}</span>}
      <span className="mt-2 flex flex-wrap items-center gap-1.5">
        {dataset.data_type ? <TypeTag type={dataset.data_type} /> : <span className={tag}>Type not given</span>}
        {dataset.references?.map((reference) => <span key={reference} className={tag}>{reference}</span>)}
        {dataset.size && <span className={tag}>{sizeText(dataset.size)}</span>}
      </span>
      {dataset.use_conditions && dataset.use_conditions.length > 0 && (
        <span className="mt-2 block text-[13px] leading-5 text-ink">{dataset.use_conditions.map((condition) => condition.label).join('. ')}</span>
      )}
    </>
  );
  const box = 'box-border block w-full rounded-xl border border-solid border-line-soft bg-white px-3.5 py-3 text-left font-sans';
  if (!onOpen) return <div className={box}>{body}</div>;
  return (
    <button type="button" onClick={onOpen} className={`${box} cursor-pointer hover:bg-hover ${focusRing}`}>
      {body}
    </button>
  );
}
