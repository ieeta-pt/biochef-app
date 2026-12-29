// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadSettings } from '../services/settings';
import App from './App';

vi.mock('../features/explore/ExplorePage', () => ({ default: () => <p>The tools</p> }));
vi.mock('./BuildPage', () => ({ default: () => <p>The builder</p> }));
vi.mock('../features/studies/StudiesPage', () => ({ default: () => <p>The list of studies</p> }));
// What the bar asks of the studies has its own tests, in needs.test.tsx. Here nothing asks the network.
vi.mock('../features/studies/useNeeds', () => ({ useNeeds: () => null }));
vi.mock('./About', async () => {
  throw new Error('The file did not come');
});

async function open(address: string) {
  window.location.hash = address;
  render(<App />);
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 50));
  });
}

function barWidth() {
  return document.documentElement.style.getPropertyValue('--bar-width');
}

async function useSettings(values: Record<string, string>) {
  vi.stubGlobal('fetch', async () => new Response(JSON.stringify({ registryUrl: 'https://registry.test', ...values })));
  await loadSettings();
  vi.unstubAllGlobals();
}

beforeEach(async () => {
  localStorage.clear();
  sessionStorage.clear();
  await useSettings({});
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const STUDIES = { studiesUrl: 'https://studies.test', coordinatorUrl: 'https://coordinator.test', loginIssuer: 'https://login.test/', loginClientId: 'biochef-editor' };
const ana = { person: { issuer: 'https://login.test/', sub: 'a-1', name: 'Ana Maria Silva', email: 'ana@example.org' }, idToken: 'x.y.z', expiresAt: Date.now() + 600_000 };

describe('the addresses', () => {
  it('opens / on the tools', async () => {
    await open('#/');
    expect(window.location.hash).toBe('#/explore/tools');
    expect(screen.getByText('The tools')).toBeTruthy();
    expect(document.title).toBe('Tools · BioChef');
  });

  it('takes the old address for trying a tool to the builder, which tries it', async () => {
    await open('#/explore/tools/grep/try');
    expect(window.location.hash).toBe('#/build?tool=grep&try=1');
    expect(screen.getByText('The builder')).toBeTruthy();
  });

  it('takes /explore to the tools', async () => {
    await open('#/explore');
    expect(window.location.hash).toBe('#/explore/tools');
    expect(screen.getByText('The tools')).toBeTruthy();
  });

  it('takes /workflow to /build', async () => {
    await open('#/workflow');
    expect(window.location.hash).toBe('#/build');
    expect(screen.getByText('The builder')).toBeTruthy();
  });

  it('says when a page does not exist, with the way to the Builder', async () => {
    await open('#/nowhere');
    expect(screen.getByRole('heading', { name: 'This page does not exist' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Open the Builder' }).getAttribute('href')).toBe('#/build');
  });

  it('keeps the page when only its address changes', async () => {
    await open('#/nowhere');
    const heading = screen.getByRole('heading', { name: 'This page does not exist' });
    act(() => {
      window.location.hash = '#/nowhere/else';
      // The browser sends this when the address changes. happy-dom does not.
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    expect(screen.getByRole('heading', { name: 'This page does not exist' })).toBe(heading);
  });

  it('says when a page did not load, and the bar still works', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await open('#/about');
    expect(screen.getByRole('heading', { name: 'This page did not load' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();

    fireEvent.click(screen.getByRole('link', { name: 'Builder' }));
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 50));
    });
    expect(screen.getByText('The builder')).toBeTruthy();
  });
});

describe('the bar', () => {
  it('marks the place where you are', async () => {
    await open('#/build');
    expect(screen.getByRole('link', { name: 'Builder' }).getAttribute('aria-current')).toBe('page');
    expect(screen.getByRole('link', { name: 'Explore' }).getAttribute('aria-current')).toBeNull();
  });

  it('remembers whether it is open, and tells the page its width', async () => {
    await open('#/build');
    expect(barWidth()).toBe('88px');
    fireEvent.click(screen.getByRole('button', { name: 'Expand the menu' }));
    expect(barWidth()).toBe('264px');
    expect(screen.getByRole('link', { name: 'Workflow Builder' })).toBeTruthy();
    cleanup();

    await open('#/build');
    expect(screen.getByRole('button', { name: 'Collapse the menu' }).getAttribute('aria-expanded')).toBe('true');
    expect(barWidth()).toBe('264px');
  });

  it('still opens and closes when the browser does not let it store anything', async () => {
    // As in a browser that blocks storage, where even reaching it throws.
    vi.spyOn(window, 'localStorage', 'get').mockImplementation(() => {
      throw new DOMException('Blocked', 'SecurityError');
    });
    await open('#/build');
    fireEvent.click(screen.getByRole('button', { name: 'Expand the menu' }));
    expect(screen.getByRole('button', { name: 'Collapse the menu' })).toBeTruthy();
    expect(barWidth()).toBe('264px');
  });

  describe('on a narrow screen', () => {
    beforeEach(() => {
      // A phone 390 px wide.
      const width = 390;
      vi.spyOn(window, 'matchMedia').mockImplementation(
        (query) =>
          ({
            matches: Number(/min-width: (\d+)px/.exec(query)?.[1] ?? 0) <= width && Number(/max-width: (\d+)px/.exec(query)?.[1] ?? Infinity) >= width,
            addEventListener: () => undefined,
            removeEventListener: () => undefined,
          }) as unknown as MediaQueryList,
      );
    });
    const settle = () => act(async () => void (await new Promise((resolve) => setTimeout(resolve, 50))));

    it('is one row that says where you are, and takes no width', async () => {
      await open('#/build');
      expect(barWidth()).toBe('0px');
      expect(document.documentElement.style.getPropertyValue('--page-height')).toBe('calc(100dvh - 56px)');
      expect(screen.getByText('Builder')).toBeTruthy();
      expect(screen.queryByRole('link', { name: 'Explore' })).toBeNull();
      expect(screen.queryByRole('button', { name: 'Expand the menu' })).toBeNull();
    });

    it('opens the places over the page, and closes when you choose one, or the one where you are', async () => {
      await open('#/build');
      fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
      await settle();
      expect(screen.getByRole('link', { name: 'Workflow Builder' }).getAttribute('aria-current')).toBe('page');
      fireEvent.click(screen.getByRole('link', { name: 'Workflow Builder' }));
      await settle();
      expect(screen.queryByRole('link', { name: 'Explore' })).toBeNull();

      fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
      await settle();
      fireEvent.click(screen.getByRole('link', { name: 'Explore' }));
      await settle();
      expect(window.location.hash).toBe('#/explore/tools');
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Menu' }));
    });

    it('opens the account menu above its button, because beside it there is no room', async () => {
      await useSettings(STUDIES);
      sessionStorage.setItem('biochef.login.session', JSON.stringify(ana));
      await open('#/build');
      fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
      await settle();
      fireEvent.click(screen.getByRole('button', { name: 'Account' }));
      await settle();
      expect(screen.getByRole('menu').getAttribute('data-side')).toBe('top');
    });

    it('closes when the back button changes the page under it', async () => {
      await open('#/build');
      fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
      await settle();
      act(() => {
        window.location.hash = '#/nowhere';
        window.dispatchEvent(new PopStateEvent('popstate'));
      });
      await settle();
      expect(screen.queryByRole('dialog')).toBeNull();
    });
  });

  it('skips to the page without changing the address', async () => {
    await open('#/build');
    fireEvent.click(screen.getByRole('button', { name: 'Skip to the page' }));
    expect(document.activeElement?.id).toBe('page');
    expect(window.location.hash).toBe('#/build');
  });
});

describe('the studies', () => {
  it('are not in the bar, and have no address, when the server has no studies', async () => {
    await open('#/studies');
    expect(screen.queryByRole('link', { name: 'Studies' })).toBeNull();
    expect(screen.getByRole('heading', { name: 'This page does not exist' })).toBeTruthy();
  });

  it('are in the bar when the server has studies, and ask someone who has not signed in to sign in', async () => {
    await useSettings(STUDIES);
    await open('#/studies');
    expect(screen.getByRole('link', { name: 'Studies' }).getAttribute('aria-current')).toBe('page');
    expect(screen.getByRole('button', { name: 'Sign in with LS Login' })).toBeTruthy();
    expect(screen.queryByText('The list of studies')).toBeNull();
  });

  it('show the list to someone signed in', async () => {
    await useSettings(STUDIES);
    sessionStorage.setItem('biochef.login.session', JSON.stringify(ana));
    await open('#/studies');
    expect(screen.getByText('The list of studies')).toBeTruthy();
    expect(document.title).toBe('Studies · BioChef');
  });
});

describe('a server without studies', () => {
  it('has no account page', async () => {
    await open('#/account');
    expect(screen.getByRole('heading', { name: 'This page does not exist' })).toBeTruthy();
    expect(screen.queryByText(/Sign in/)).toBeNull();
  });
});

describe('the account in the bar', () => {
  it('has no Sign in when the server has no studies', async () => {
    await open('#/build');
    expect(screen.queryByText('Sign in')).toBeNull();
  });

  it('has Sign in when the server has studies', async () => {
    await useSettings(STUDIES);
    await open('#/build');
    expect(screen.getByRole('button', { name: 'Sign in' })).toBeTruthy();
  });

  it('shows the initials and You, and Sign out forgets the session in this browser', async () => {
    await useSettings(STUDIES);
    sessionStorage.setItem('biochef.login.session', JSON.stringify(ana));
    localStorage.setItem('biochef.signed-in-before', '1');
    await open('#/build');
    const you = screen.getByRole('button', { name: 'Account' });
    expect(you.textContent).toBe('ASYou');
    fireEvent.click(you);
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    expect(screen.getByText('Ana Maria Silva')).toBeTruthy();
    expect(screen.getByText('ana@example.org')).toBeTruthy();
    fireEvent.click(screen.getByRole('menuitem', { name: 'Sign out' }));
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    expect(sessionStorage.getItem('biochef.login.session')).toBeNull();
    expect(localStorage.getItem('biochef.signed-in-before')).toBeNull();
    expect(screen.getByRole('button', { name: 'Sign in' })).toBeTruthy();
  });

  it('drops the runs signed and not sent at Sign out, from a page that does not send', async () => {
    await useSettings(STUDIES);
    sessionStorage.setItem('biochef.login.session', JSON.stringify(ana));
    sessionStorage.setItem('biochef.sending', '{}');
    // Enough of IndexedDB to see which store is emptied.
    const cleared: string[] = [];
    vi.stubGlobal('indexedDB', {
      open: (db: string) => {
        const objectStore = (name: string) => ({ clear: () => (cleared.push(`${db}/${name}`), {}) });
        const request: { result: unknown; onsuccess?: () => void } = { result: { transaction: () => ({ objectStore }), close: () => undefined } };
        setTimeout(() => request.onsuccess?.());
        return request;
      },
    });
    await open('#/explore/tools');
    fireEvent.click(screen.getByRole('button', { name: 'Account' }));
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    fireEvent.click(screen.getByRole('menuitem', { name: 'Sign out' }));
    await vi.waitFor(() => expect(cleared).toEqual(['biochef-runs/unsent']));
    expect(sessionStorage.getItem('biochef.sending')).toBeNull();
    vi.unstubAllGlobals();
  });

  it('shows what a page of studies asks of someone who has not signed in', async () => {
    await useSettings(STUDIES);
    const { RequiresAccount } = await import('./NeedsAccount');
    render(<RequiresAccount><p>The studies</p></RequiresAccount>);
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    expect(screen.queryByText('The studies')).toBeNull();
    expect(screen.getByRole('button', { name: 'Sign in with LS Login' })).toBeTruthy();
  });

  it('says what the account page is for to someone who has not signed in, and not what studies are', async () => {
    await useSettings(STUDIES);
    await open('#/account');
    await act(async () => undefined);
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Account');
    expect(screen.getByText('Sign in to see your profile and your keys.')).toBeTruthy();
    expect(screen.queryByText(/Studies are where/)).toBeNull();
  });

  it('takes the studies off the page when the person signs out, here or in another tab', async () => {
    await useSettings(STUDIES);
    const { RequiresAccount } = await import('./NeedsAccount');
    const { signOut } = await import('../services/login/login');
    for (const leave of [
      signOut,
      () => window.dispatchEvent(new StorageEvent('storage', { key: 'biochef.signed-in-before', newValue: null })),
    ]) {
      sessionStorage.setItem('biochef.login.session', JSON.stringify(ana));
      localStorage.setItem('biochef.signed-in-before', '1');
      const { unmount } = render(<RequiresAccount><p>The studies</p></RequiresAccount>);
      await act(async () => undefined);
      expect(screen.getByText('The studies')).toBeTruthy();
      act(() => void leave());
      expect(screen.queryByText('The studies')).toBeNull();
      expect(screen.getByRole('button', { name: 'Sign in with LS Login' })).toBeTruthy();
      unmount();
    }
  });

  it('asks again when the back button brings the page back still waiting for LS Login', async () => {
    await useSettings(STUDIES);
    const login = await import('../services/login/login');
    const ask = vi.spyOn(login, 'openAccountPage').mockResolvedValueOnce('leaving').mockResolvedValue('out');
    const { RequiresAccount } = await import('./NeedsAccount');
    render(<RequiresAccount><p>The studies</p></RequiresAccount>);
    await act(async () => undefined);
    expect(screen.getByText('Checking your sign in')).toBeTruthy();
    await act(async () => void window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: true })));
    expect(ask).toHaveBeenCalledTimes(2);
    expect(screen.getByRole('button', { name: 'Sign in with LS Login' })).toBeTruthy();
  });

  it('still draws the page and Sign in when the browser blocks storage', async () => {
    await useSettings(STUDIES);
    vi.spyOn(window, 'sessionStorage', 'get').mockImplementation(() => {
      throw new DOMException('Blocked', 'SecurityError');
    });
    await open('#/build');
    expect(screen.getByText('The builder')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Sign in' })).toBeTruthy();
  });
});
