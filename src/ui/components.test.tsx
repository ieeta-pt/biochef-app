// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Button } from './Button';
import { Dialog, DialogClose } from './Dialog';
import { Field } from './Field';
import { Input } from './Input';
import { TextArea } from './TextArea';
import { Toasts, toast } from './Toasts';

afterEach(cleanup);

async function settle() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 50));
  });
}

describe('Dialog', () => {
  it('opens, closes with Escape, and gives the focus back to the button that opened it', async () => {
    render(<Dialog trigger={<Button>Leave</Button>} title="Leave the study?" actions={<DialogClose><Button>Cancel</Button></DialogClose>} />);
    const opener = screen.getByRole('button', { name: 'Leave' });
    opener.focus();
    fireEvent.click(opener);
    await settle();
    const dialog = screen.getByRole('dialog', { name: 'Leave the study?' });
    expect(dialog.contains(document.activeElement)).toBe(true);

    fireEvent.keyDown(document.activeElement ?? dialog, { key: 'Escape' });
    await settle();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(opener);
  });
});

describe('Field', () => {
  it.each([
    ['an input', <Input key="input" />],
    ['a text area', <TextArea key="textarea" />],
  ])('ties the label, the help and the error to %s', (_, control) => {
    render(
      <Field label="Ends on" help="The last day of the study." error="Pick a day after today.">
        {control}
      </Field>,
    );
    const field = screen.getByLabelText('Ends on');
    const described = (field.getAttribute('aria-describedby') ?? '').split(' ').map((id) => document.getElementById(id)?.textContent);
    expect(described).toContain('Pick a day after today.');
    expect(described).toContain('The last day of the study.');
    expect(field.getAttribute('aria-invalid')).toBe('true');
  });

  it('has no error to read when there is none', () => {
    render(
      <Field label="Name">
        <Input />
      </Field>,
    );
    const field = screen.getByLabelText('Name');
    expect(field.getAttribute('aria-invalid')).toBeNull();
  });
});

describe('Button', () => {
  it('does not call onClick while busy, and says that it is working', () => {
    const onClick = vi.fn();
    render(
      <Button busy onClick={onClick}>
        Send
      </Button>,
    );
    const button = screen.getByRole('button', { name: /Send/ });
    fireEvent.click(button);
    expect(onClick).not.toHaveBeenCalled();
    expect(button.getAttribute('aria-busy')).toBe('true');
    expect(button.textContent).toContain('working');
  });

  it('calls onClick when it is not busy', () => {
    const onClick = vi.fn();
    render(<Button onClick={onClick}>Send</Button>);
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    expect(onClick).toHaveBeenCalledTimes(1);
  });
});

// Base UI shows the close of a toast to screen readers once the notices have
// the focus (F6), so look for it by its label.
const dismissButtons = () => [...document.querySelectorAll<HTMLButtonElement>('button[aria-label="Dismiss"]')];

describe('toast', () => {
  it('keeps an error until it is closed, and lets a notice go', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      render(<Toasts />);
      act(() => {
        toast({ title: 'Saved' });
        toast({ kind: 'error', title: 'Node B does not answer' });
      });
      await act(async () => {
        vi.advanceTimersByTime(60_000);
      });
      await settle();
      // Each toast has one Dismiss button.
      expect(screen.queryAllByText('Saved')).toHaveLength(0);
      expect(dismissButtons()).toHaveLength(1);
      expect(screen.getAllByText('Node B does not answer').length).toBeGreaterThan(0);

      fireEvent.click(dismissButtons()[0]);
      await settle();
      expect(dismissButtons()).toHaveLength(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('has a tick on what went well, and not on a warning, which goes like any notice', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      render(<Toasts />);
      const icon = (title: string) => screen.getAllByText(title).map((said) => said.closest('.bg-toast')?.querySelector('svg')?.getAttribute('class')).find(Boolean);
      act(() => {
        toast({ title: 'Results are ready' });
        toast({ kind: 'warning', title: 'It ended without results' });
      });
      await settle();
      expect(icon('Results are ready')).toContain('circle-check');
      expect(icon('It ended without results')).toContain('circle-alert');
      await act(async () => {
        vi.advanceTimersByTime(60_000);
      });
      await settle();
      expect(dismissButtons()).toHaveLength(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('shows three at a time, and the older ones when there is room', async () => {
    render(<Toasts />);
    act(() => {
      for (const n of [1, 2, 3, 4]) toast({ kind: 'error', title: `Error ${n}` });
    });
    await settle();
    expect(screen.queryAllByText('Error 1')).toHaveLength(0);
    expect(dismissButtons()).toHaveLength(3);

    fireEvent.click(dismissButtons()[0]);
    await settle();
    expect(screen.getAllByText('Error 1').length).toBeGreaterThan(0);
    expect(dismissButtons()).toHaveLength(3);
  });
});
