import { useEffect, useState } from 'react';
import type { ManagersRead } from '../core/approvals';

// What the manager of each node reads before deciding. The names of the tools come after, from the catalogue.
export function WhatManagersRead({ read }: { read: { now: ManagersRead; named: Promise<ManagersRead> } }) {
  const [named, setNamed] = useState<ManagersRead | null>(null);
  useEffect(() => {
    let current = true;
    setNamed(null);
    // Without the catalogue, what is shown stays as the registry keeps it.
    read.named.then((next) => current && setNamed(next), (error: unknown) => console.warn(error));
    return () => {
      current = false;
    };
  }, [read]);
  const { steps, returns, held } = named ?? read.now;
  return (
    <div className="flex flex-col gap-3 text-sm leading-5">
      <ol className="m-0 flex list-decimal flex-col gap-2 pl-5">
        {steps.map((step) => (
          <li key={step.id} className="break-words">
            <b className="font-semibold">{step.name}</b>
            {step.version && <span className="text-soft">, {step.version}</span>}
            <span className="block text-xs break-words text-muted">{step.digest ? `${step.tool}, ${step.digest.slice(0, 19)}…` : `${step.tool}, with no digest`}</span>
            <span className="block break-words text-soft">{step.parameters.length ? step.parameters.join('; ') : 'No parameters set, so each node uses those of the recipe.'}</span>
          </li>
        ))}
      </ol>
      <p className="m-0 break-words">
        <b className="font-semibold">What comes back from each node: </b>
        {returns.length ? returns.join('; ') : 'nothing'}.
      </p>
      {held && <p className="m-0 rounded-lg bg-warn-bg px-3 py-2.5 break-words text-warn">{held}</p>}
    </div>
  );
}
