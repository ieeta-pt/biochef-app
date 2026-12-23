import { Component } from 'react';
import type { ReactNode } from 'react';
import { Button } from '../ui/Button';
import { Page } from '../ui/Page';

interface PageErrorProps {
  // Where the page is. A new address gets a new try.
  address: string;
  children: ReactNode;
}

interface PageErrorState {
  failed: boolean;
}

// What shows instead of a page that broke, with the bar still there.
// Try again loads the app again, because React.lazy keeps a failed load and
// never asks for the file a second time.
export class PageError extends Component<PageErrorProps, PageErrorState> {
  state: PageErrorState = { failed: false };

  static getDerivedStateFromError(): PageErrorState {
    return { failed: true };
  }

  // A key with the address would do this too, but it would also start a page
  // again when only its address changes, such as when a tool opens next to the list.
  componentDidUpdate(before: PageErrorProps, { failed }: PageErrorState) {
    if (failed && before.address !== this.props.address) this.setState({ failed: false });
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
