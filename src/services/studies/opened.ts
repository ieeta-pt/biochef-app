import type { JoinRequest } from './index';

// The invitation this tab opened, so it is still there after LS Login. Only in this tab, and gone
// once it is answered, because its secret opens the study to whoever has it.
export type Opened = { id: string; secret: string; signed: JoinRequest | null };

const KEY = 'biochef.invitation';

export const openedInvitation = {
  read(): Opened | null {
    try {
      const text = sessionStorage.getItem(KEY);
      return text ? (JSON.parse(text) as Opened) : null;
    } catch {
      return null;
    }
  },
  write(value: Opened): void {
    sessionStorage.setItem(KEY, JSON.stringify(value));
  },
  clear(): void {
    try {
      sessionStorage.removeItem(KEY);
    } catch {
      // Nothing was kept.
    }
  },
};
