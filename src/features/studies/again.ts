import { NeedsLogin } from '../../services/http';
import { startLogin } from '../../services/login/login';
import { toast } from '../../ui/Toasts';

// The button beside something that did not work.
export type Again = { label: string; go: () => void };

// When the session ended, trying again does nothing. This goes to LS Login and comes back to the same page.
export const SIGN_IN_AGAIN: Again = {
  label: 'Sign in again',
  go: () => void startLogin().catch((error: unknown) => toast({ title: error instanceof Error ? error.message : String(error), kind: 'error' })),
};

// Why something the person asked for did not work, and whether signing in is what is missing.
export type Wrong = { text: string; login: boolean };
export const wrongOf = (error: unknown): Wrong => ({ text: error instanceof Error ? error.message : String(error), login: error instanceof NeedsLogin });
