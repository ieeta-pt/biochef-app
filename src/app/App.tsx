import { useEffect } from 'react';
import { HashRouter, useLocation } from 'react-router-dom';
import { PHRASES, takeNotice } from '../services/login/login';
import { dropUnsentAtSignOut } from '../services/sendStore';
import { Toasts, toast } from '../ui/Toasts';
import { signIn } from './Account';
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
      <PageError address={pathname}>
        <AppRoutes />
      </PageError>
    </div>
  );
}

// What went wrong on the way back from LS Login, said once the page is back where it was.
function LoginNotice() {
  useEffect(() => {
    const notice = takeNotice();
    if (!notice) return;
    const again = notice !== PHRASES.notAnswering;
    toast({ title: notice, kind: 'error', action: { label: again ? 'Sign in' : 'Try again', onClick: () => signIn() } });
  }, []);
  return null;
}

export default function App() {
  useEffect(dropUnsentAtSignOut, []);
  return (
    <HashRouter>
      <Bar />
      <Content />
      <Toasts />
      <LoginNotice />
    </HashRouter>
  );
}
