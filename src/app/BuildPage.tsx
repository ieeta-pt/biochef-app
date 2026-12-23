import { ReactFlowProvider } from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import './reactFlow.css';
import WorkflowPage from '../pages/WorkflowPage';

// Here, so that React Flow loads with the Builder and not with the first page.
// Its look comes after its own styles, or they would undo it.
export default function BuildPage() {
  return (
    <ReactFlowProvider>
      <WorkflowPage />
    </ReactFlowProvider>
  );
}
