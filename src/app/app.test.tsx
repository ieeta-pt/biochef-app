// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App from './App';

vi.mock('../features/explore/ExplorePage', () => ({ default: () => <p>The tools</p> }));
vi.mock('../pages/ToolsPage', () => ({ default: ({ toolId }: { toolId: string }) => <p>Trying {toolId}</p> }));
vi.mock('./BuildPage', () => ({ default: () => <p>The builder</p> }));
vi.mock('../pages/AboutPage', async () => {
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

beforeEach(() => localStorage.clear());
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('the addresses', () => {
  it('opens / on the tools', async () => {
    await open('#/');
    expect(window.location.hash).toBe('#/explore/tools');
    expect(screen.getByText('The tools')).toBeTruthy();
    expect(document.title).toBe('Tools · BioChef');
  });

  it('opens trying a tool on the old tools page, with the tool chosen', async () => {
    await open('#/explore/tools/grep/try');
    expect(screen.getByText('Trying grep')).toBeTruthy();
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

  it('takes no width on a narrow screen, where it is a row at the top', async () => {
    const narrow = { matches: true, addEventListener: () => undefined, removeEventListener: () => undefined };
    vi.spyOn(window, 'matchMedia').mockReturnValue(narrow as unknown as MediaQueryList);
    await open('#/build');
    expect(barWidth()).toBe('0px');
    expect(screen.queryByRole('button', { name: 'Expand the menu' })).toBeNull();
  });

  it('skips to the page without changing the address', async () => {
    await open('#/build');
    fireEvent.click(screen.getByRole('button', { name: 'Skip to the page' }));
    expect(document.activeElement?.id).toBe('page');
    expect(window.location.hash).toBe('#/build');
  });
});
