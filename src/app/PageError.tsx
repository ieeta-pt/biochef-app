import { Component } from 'react';
import type { ReactNode } from 'react';
import { Button } from '../ui/Button';
import { Page } from '../ui/Page';

interface PageErrorState {
  failed: boolean;
}

// What shows instead of a page that broke, with the bar still there.
// Try again loads the app again, because React.lazy keeps a failed load and
// never asks for the file a second time.
export class PageError extends Component<{ children: ReactNode }, PageErrorState> {
  state: PageErrorState = { failed: false };

  static getDerivedStateFromError(): PageErrorState {
    return { failed: true };
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <Page title="This page did not load">
        <Button variant="primary" onClick={() => window.location.reload()}>
          Try again
        </Button>
      </Page>
    );
  }
}
