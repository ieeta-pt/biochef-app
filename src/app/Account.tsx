import { Menu } from '@base-ui/react/menu';
import { LogIn } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { session, signOut, startLogin, whenSignedOut } from '../services/login/login';
import type { Person } from '../services/login/login';
import { settings } from '../services/settings';
import { focusRing } from '../ui/focus';
import { toast } from '../ui/Toasts';
import { barItem } from './barLook';

const RESET = 'm-0 cursor-pointer border-0 bg-transparent text-left';
const MENU_ITEM =
  'flex min-h-11 cursor-pointer items-center rounded-lg px-2.5 text-[15px] leading-5 font-medium outline-0 data-[highlighted]:bg-tint-strong data-[highlighted]:text-deep data-[highlighted]:outline-2 data-[highlighted]:-outline-offset-2 data-[highlighted]:outline-action';

export function initials(person: Person): string {
  const words = (person.name ?? person.email ?? person.sub).trim().split(/[\s@._-]+/).filter(Boolean);
  const letters = words.length > 1 ? words[0][0] + words[words.length - 1][0] : (words[0] ?? '?').slice(0, 2);
  return letters.toUpperCase();
}

// Leaves the page for LS Login, and says so when LS Login does not answer.
export function signIn(returnTo?: string) {
  startLogin({ returnTo }).catch((error: unknown) =>
    toast({ title: error instanceof Error ? error.message : String(error), kind: 'error' }),
  );
}

// The bottom of the bar: Sign in, or who is signed in, with Sign out.
export function Account({ wide, side = 'right' }: { wide: boolean; side?: 'right' | 'top' }) {
  const [person, setPerson] = useState(() => session()?.person);
  useEffect(() => whenSignedOut(() => setPerson(undefined)), []);
  if (!settings().studies) return null;
  const look = barItem(wide, false);

  if (!person) {
    return (
      <button type="button" className={`${RESET} ${look.item}`} onClick={() => signIn()}>
        <span className={look.pill}>
          <LogIn aria-hidden="true" size={20} strokeWidth={1.8} />
        </span>
        <span>{wide ? 'Sign in with LS Login' : 'Sign in'}</span>
      </button>
    );
  }

  return (
    <Menu.Root>
      <Menu.Trigger className={`${RESET} ${look.item}`} aria-label="Account">
        <span className={look.pill}>
          <span
            aria-hidden="true"
            className={`inline-flex items-center justify-center rounded-full bg-brand font-semibold text-white ${wide ? 'size-[26px] text-[11px]' : 'size-[30px] text-xs'}`}
          >
            {initials(person)}
          </span>
        </span>
        <span className="min-w-0 truncate">{wide ? (person.name ?? 'You') : 'You'}</span>
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Positioner side={side} align={side === 'top' ? 'start' : 'end'} sideOffset={8} collisionPadding={8} className="z-50">
          <Menu.Popup
            className={`box-border w-[264px] max-w-[calc(100vw-16px)] rounded-xl border border-solid border-line bg-white p-1.5 font-sans text-ink shadow-[0_12px_32px_rgba(23,28,27,.16)] ${focusRing}`}
          >
            <div className="px-2.5 pt-1.5 pb-2">
              {person.name && <p className="m-0 truncate text-[15px] leading-5 font-semibold">{person.name}</p>}
              {person.email && <p className="m-0 truncate text-sm leading-5 text-muted">{person.email}</p>}
            </div>
            <Menu.LinkItem closeOnClick className={`${MENU_ITEM} text-ink no-underline`} render={<Link to="/account" />}>
              Account and keys
            </Menu.LinkItem>
            <Menu.Item className={MENU_ITEM} onClick={signOut}>
              Sign out
            </Menu.Item>
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  );
}
