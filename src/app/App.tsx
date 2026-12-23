import { HashRouter, useLocation } from 'react-router-dom';
import { Toasts } from '../ui/Toasts';
import { Bar, PAGE_ID } from './Bar';
import { PageError } from './PageError';
import { AppRoutes } from './routes';

function Content() {
  const { pathname } = useLocation();
  return (
    <div
      id={PAGE_ID}
      tabIndex={-1}
      className="ml-[var(--bar-width)] outline-none transition-[margin-left] duration-[180ms] motion-reduce:transition-none"
    >
      {/* A new address gets a new chance, so one broken page does not take the others with it. */}
      <PageError key={pathname}>
        <AppRoutes />
      </PageError>
    </div>
  );
}

export default function App() {
  return (
    <HashRouter>
      <Bar />
      <Content />
      <Toasts />
    </HashRouter>
  );
}
