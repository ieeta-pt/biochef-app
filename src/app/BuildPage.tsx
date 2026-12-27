import { ReactFlowProvider } from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import './reactFlow.css';
import BuilderPage, { type ToolToAdd } from '../features/build/BuilderPage';

// Here, so that React Flow loads with the Builder and not with the first page.
// Its look comes after its own styles, or they would undo it.
export default function BuildPage() {
  const [params, setParams] = useSearchParams();
  const [toolToAdd, setToolToAdd] = useState<ToolToAdd | null>(null);

  // /build?tool=<id> adds the tool once, and /build?tool=<id>&try=1 tries it on example data.
  // The address loses both without a new entry in the history, so reloading or going back does
  // not add it again.
  useEffect(() => {
    const tool = params.get('tool');
    if (!tool) return;
    setToolToAdd({ id: tool, tryIt: params.get('try') === '1' });
    const rest = new URLSearchParams(params);
    rest.delete('tool');
    rest.delete('try');
    setParams(rest, { replace: true });
  }, [params, setParams]);

  const onToolAdded = useCallback(() => setToolToAdd(null), []);

  return (
    <ReactFlowProvider>
      <BuilderPage toolToAdd={toolToAdd} onToolAdded={onToolAdded} />
    </ReactFlowProvider>
  );
}
