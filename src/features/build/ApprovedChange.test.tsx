// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { InStudy } from '../../core/workflow/inStudy';
import { ApprovedChange } from './ApprovedChange';

afterEach(cleanup);
const study: InStudy = { id: 's1', name: 'Rare variants', workflow: { nodes: [], edges: [] }, digest: 'sha256:w', version: 4, next: 5, approved: ['Node A', 'Node C'], same: false };

describe('the question about a workflow that nodes approved', () => {
  it('says what changed, who approves it again, and that the approved one stays', () => {
    const [onNew, onCopy, onUndo] = [vi.fn(), vi.fn(), vi.fn()];
    render(<ApprovedChange name="Allele frequency" study={study} changes={['You changed include in View (BCFtools) from INFO/DP>=20 to INFO/DP>=30.']} covered={false} onNew={onNew} onCopy={onCopy} onUndo={onUndo} />);
    expect(screen.getByRole('status').textContent).toContain('This change makes version 5 of Allele frequency');
    expect(screen.getByText('You changed include in View (BCFtools) from INFO/DP>=20 to INFO/DP>=30. Node A and Node C have to approve version 5. Version 4 stays as it is and still runs.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Make version 5' }));
    fireEvent.click(screen.getByRole('button', { name: 'Make a copy to test' }));
    fireEvent.click(screen.getByRole('button', { name: 'Undo the change' }));
    expect([onNew, onCopy, onUndo].map((each) => each.mock.calls.length)).toEqual([1, 1, 1]);
  });

  it('counts the changes when there is more than one', () => {
    render(<ApprovedChange name="Allele frequency" study={{ ...study, approved: ['Node A'] }} changes={['a', 'b', 'c']} covered={false} onNew={() => undefined} onCopy={() => undefined} onUndo={() => undefined} />);
    expect(screen.getByText('You made 3 changes. Node A has to approve version 5. Version 4 stays as it is and still runs.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Undo the changes' })).toBeTruthy();
  });
});
