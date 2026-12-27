import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { openAccountPage } from '../services/login/login';
import { Button } from '../ui/Button';
import { Page } from '../ui/Page';
import { Spinner } from '../ui/Spinner';
import { signIn } from './Account';

// What a page of studies shows to someone who has not signed in.
export function NeedsAccount() {
  return (
    <Page title="Studies">
      <div className="flex max-w-[560px] flex-col items-start gap-3">
        <p className="m-0 text-soft">
          Studies are where you run workflows in the nodes, with other researchers. Sign in to see the ones you made or
          joined, and what needs you in each.
        </p>
        <Button variant="primary" onClick={() => signIn()}>
          Sign in with LS Login
        </Button>
        <p className="m-0 text-sm leading-5 text-muted">LS Login brings you back to your studies.</p>
      </div>
    </Page>
  );
}

// A page that needs an account. It renews the login first when it is about to end.
export function RequiresAccount({ children }: { children: ReactNode }) {
  const [state, setState] = useState<'in' | 'out' | 'leaving' | 'asking'>('asking');
  useEffect(() => {
    let open = true;
    openAccountPage().then((next) => open && setState(next));
    return () => {
      open = false;
    };
  }, []);
  if (state === 'in') return <>{children}</>;
  if (state === 'out') return <NeedsAccount />;
  return (
    <div className="flex h-[var(--page-height)] items-center justify-center">
      <Spinner label="Checking your sign in" />
    </div>
  );
}
