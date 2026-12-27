import { ReactFlowProvider } from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import './reactFlow.css';
import BuilderPage from '../features/build/BuilderPage';
import WorkflowPanel, { edgeTypes, nodeTypes } from '../pages/WorkflowPage';

// Here, so that React Flow loads with the Builder and not with the first page.
// Its look comes after its own styles, or they would undo it.
export default function BuildPage() {
  const [params, setParams] = useSearchParams();
  const [toolToAdd, setToolToAdd] = useState<string | null>(null);

  // /build?tool=<id> adds the tool once. The address loses it without a new
  // entry in the history, so reloading or going back does not add it again.
  useEffect(() => {
    const tool = params.get('tool');
    if (!tool) return;
    setToolToAdd(tool);
    const rest = new URLSearchParams(params);
    rest.delete('tool');
    setParams(rest, { replace: true });
  }, [params, setParams]);

  const onToolAdded = useCallback(() => setToolToAdd(null), []);

  return (
    <ReactFlowProvider>
      <BuilderPage
        toolToAdd={toolToAdd}
        onToolAdded={onToolAdded}
        nodeTypes={nodeTypes}
        edgeTypes={edgeTypes}
        panel={(chosen) => <WorkflowPanel selectedId={chosen} />}
      />
    </ReactFlowProvider>
  );
}
