import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { openAccountPage, whenSignedOut } from '../services/login/login';
import { Button } from '../ui/Button';
import { Page } from '../ui/Page';
import { Spinner } from '../ui/Spinner';
import { signIn } from './Account';

interface NeedsAccountProps {
  title?: string;
  // Why to sign in, on a page that is not about studies.
  why?: string;
  // What the button says, when signing in is for one thing.
  action?: string;
}

// What a page of studies, or another that needs an account, shows to someone who has not signed in.
export function NeedsAccount({ title = 'Studies', why, action = 'Sign in with LS Login' }: NeedsAccountProps) {
  return (
    <Page title={title}>
      <div className="flex max-w-[560px] flex-col items-start gap-3">
        <p className="m-0 text-soft">
          {why ??
            'Studies are where you run workflows in the nodes, with other researchers. Sign in to see the ones you made or joined, and what needs you in each.'}
        </p>
        <Button variant="primary" onClick={() => signIn()}>
          {action}
        </Button>
        <p className="m-0 text-sm leading-5 text-muted">LS Login brings you back {why ? 'here' : 'to your studies'}.</p>
      </div>
    </Page>
  );
}

// A page that needs an account. It renews the login first when it is about to end.
export function RequiresAccount({ children, ...signedOut }: NeedsAccountProps & { children: ReactNode }) {
  const [state, setState] = useState<'in' | 'out' | 'leaving' | 'asking'>('asking');
  useEffect(() => {
    let open = true;
    const ask = () => openAccountPage().then((next) => open && setState(next));
    ask();
    // The back button can bring this page back as it was left, still waiting for LS Login.
    const back = (event: PageTransitionEvent) => event.persisted && ask();
    window.addEventListener('pageshow', back);
    return () => {
      open = false;
      window.removeEventListener('pageshow', back);
    };
  }, []);
  useEffect(() => whenSignedOut(() => setState('out')), []);
  if (state === 'in') return <>{children}</>;
  if (state === 'out') return <NeedsAccount {...signedOut} />;
  return (
    <div className="flex h-[var(--page-height)] items-center justify-center">
      <Spinner label="Checking your sign in" />
    </div>
  );
}
