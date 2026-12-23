import React, { Suspense, lazy } from 'react';
import { ReactFlowProvider } from '@xyflow/react';
import { Route, HashRouter as Router, Routes } from 'react-router-dom';
import Navbar from './components/Navbar';
import ToolsPage from './pages/ToolsPage';
import WorkflowPage from './pages/WorkflowPage';
import AboutPage from './pages/AboutPage';

// The gallery of the shared components, only in development.
const UiGallery = process.env.NODE_ENV === 'production' ? null : lazy(() => import('./app/UiGallery'));

const App = () => {
  return (
    <Router>
      <Navbar />

      <Routes>
        <Route path="/" element={<ToolsPage />} />
        <Route
          path="/workflow"
          element={
            <ReactFlowProvider>
              <WorkflowPage />
            </ReactFlowProvider>
          }
        />
        <Route path="/about" element={<AboutPage />} />
        {UiGallery && <Route path="/ui" element={<Suspense fallback={null}><UiGallery /></Suspense>} />}
      </Routes>
    </Router>
  );
};

export default App;