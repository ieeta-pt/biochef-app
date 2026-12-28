// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SettingsFailed } from './SettingsFailed';

afterEach(cleanup);

describe('the page shown when the settings did not come', () => {
  it('says why, takes the focus, and tries again', () => {
    const retry = vi.fn();
    render(<SettingsFailed reason="settings.json is not JSON." onRetry={retry} />);
    expect(screen.getByText('settings.json is not JSON.')).toBeTruthy();
    expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'BioChef could not start' }));
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(retry).toHaveBeenCalledTimes(1);
  });
});
