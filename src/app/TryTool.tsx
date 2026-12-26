import { useParams } from 'react-router-dom';
import ToolsPage from '../pages/ToolsPage';

// Trying one tool on its own stays on the old page until the builder does it.
export default function TryTool() {
  return <ToolsPage toolId={useParams().id} />;
}
