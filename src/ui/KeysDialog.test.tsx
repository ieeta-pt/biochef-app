// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { KeysChoice, KeysDialog } from './KeysDialog';

afterEach(cleanup);

async function settle() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 30));
  });
}

const problem = (a: string, b: string) => (a.length < 12 ? 'The password needs 12 characters or more.' : a !== b ? 'The two passwords are not the same.' : null);
const type = (label: RegExp | string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });

function setup(made: { name: string; save: () => void } | null = { name: 'biochef-keys-2026-12-27.age', save: vi.fn() }) {
  const props = { make: vi.fn(async () => made), passwordProblem: problem, warning: null, onDone: vi.fn(), onCancel: vi.fn() };
  render(<KeysChoice {...props} />);
  return props;
}

describe('KeysChoice', () => {
  it('asks about the copy before anything is made, and says it can only be saved now', () => {
    const props = setup();
    expect(screen.getByText(/It can only be saved now/)).toBeTruthy();
    expect(screen.getByText(/try passwords without limit, so a long phrase is better/)).toBeTruthy();
    expect(props.make).not.toHaveBeenCalled();
  });

  it('makes the copy only with two passwords that are the same and long enough', async () => {
    const props = setup();
    const save = screen.getByRole('button', { name: 'Make the keys and save the copy' });
    expect((save as HTMLButtonElement).disabled).toBe(true);
    type('A password for the copy, with 12 characters or more', '12345678901');
    type('The password again', '12345678901');
    expect(screen.getByText('The password needs 12 characters or more.')).toBeTruthy();
    type('A password for the copy, with 12 characters or more', 'a long phrase here');
    type('The password again', 'a long phrase hers');
    expect(screen.getByText('The two passwords are not the same.')).toBeTruthy();
    expect((save as HTMLButtonElement).disabled).toBe(true);
    type('The password again', 'a long phrase here');
    expect((save as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(save);
    await settle();
    expect(props.make).toHaveBeenCalledWith('a long phrase here');
  });

  it('closes only after the person says the copy is there, and can save it again', async () => {
    const copy = { name: 'biochef-keys-2026-12-27.age', save: vi.fn() };
    const props = setup(copy);
    type('A password for the copy, with 12 characters or more', 'a long phrase here');
    type('The password again', 'a long phrase here');
    fireEvent.click(screen.getByRole('button', { name: 'Make the keys and save the copy' }));
    await settle();
    expect(props.onDone).not.toHaveBeenCalled();
    expect(screen.getByText('biochef-keys-2026-12-27.age')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Save it again' }));
    expect(copy.save).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole('button', { name: 'I have the file' }));
    expect(props.onDone).toHaveBeenCalledWith(copy);
  });

  it('says why the copy matters more in this browser, when it does', () => {
    render(<KeysChoice make={async () => null} passwordProblem={problem} warning="This browser deletes them." onDone={vi.fn()} onCancel={vi.fn()} />);
    expect(screen.getByText('This browser deletes them.')).toBeTruthy();
  });

  it('goes on without a copy only when asked to', async () => {
    const props = setup(null);
    fireEvent.click(screen.getByRole('button', { name: 'Make them without a copy' }));
    await settle();
    expect(props.make).toHaveBeenCalledWith(undefined);
    expect(props.onDone).toHaveBeenCalledWith(null);
  });

  it('says why nothing was made, and stays', async () => {
    const props = { make: vi.fn(async () => Promise.reject(new Error('This browser did not keep the keys, so nothing changed. Try again.'))), passwordProblem: problem, warning: null, onDone: vi.fn(), onCancel: vi.fn() };
    render(<KeysChoice {...props} />);
    fireEvent.click(screen.getByRole('button', { name: 'Make them without a copy' }));
    await settle();
    expect(screen.getByRole('alert').textContent).toBe('This browser did not keep the keys, so nothing changed. Try again.');
    expect(props.onDone).not.toHaveBeenCalled();
  });
});

describe('KeysDialog', () => {
  it('does not close with Escape while the copy waits to be confirmed', async () => {
    const props = { make: vi.fn(async () => ({ name: 'copy.age', save: vi.fn() })), passwordProblem: problem, warning: null, onDone: vi.fn(), onCancel: vi.fn() };
    render(<KeysDialog open {...props} />);
    await settle();
    type('A password for the copy, with 12 characters or more', 'a long phrase here');
    type('The password again', 'a long phrase here');
    fireEvent.click(screen.getByRole('button', { name: 'Make the keys and save the copy' }));
    await settle();
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
    await settle();
    expect(props.onCancel).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'I have the file' }));
    expect(props.onDone).toHaveBeenCalled();
  });

  it('does not close with Escape while the keys are being made, and does again when that fails', async () => {
    let fail = (_error: Error) => {};
    const props = { make: vi.fn(() => new Promise<null>((_, reject) => (fail = reject))), passwordProblem: problem, warning: null, onDone: vi.fn(), onCancel: vi.fn() };
    render(<KeysDialog open {...props} />);
    await settle();
    fireEvent.click(screen.getByRole('button', { name: 'Make them without a copy' }));
    await settle();
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
    await settle();
    expect(props.onCancel).not.toHaveBeenCalled();
    fail(new Error('Nothing was made.'));
    await settle();
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
    await settle();
    expect(props.onCancel).toHaveBeenCalledOnce();
  });

  it('closes with Escape before anything is made', async () => {
    const props = { make: vi.fn(async () => null), passwordProblem: problem, warning: null, onDone: vi.fn(), onCancel: vi.fn() };
    render(<KeysDialog open {...props} />);
    await settle();
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
    await settle();
    expect(props.onCancel).toHaveBeenCalled();
    expect(props.make).not.toHaveBeenCalled();
  });
});
