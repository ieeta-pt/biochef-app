import { Dialog } from '@base-ui/react/dialog';
import { ExternalLink, Menu, PanelLeftClose, PanelLeftOpen, X } from 'lucide-react';
import { useEffect, useLayoutEffect, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { focusRing } from '../ui/focus';
import mark from './logo/BioChefMark.svg';
import logo from './logo/BioChefTeal.svg';
import { Account } from './Account';
import { barItem } from './barLook';
import { places } from './places';
import type { Place } from './places';

export const PAGE_ID = 'page';

const STORED = 'biochef.bar';
const NARROW = '(max-width: 760px)';

function storedOpen(): boolean {
  try {
    return localStorage.getItem(STORED) === 'open';
  } catch {
    return false;
  }
}

function storeOpen(open: boolean) {
  try {
    localStorage.setItem(STORED, open ? 'open' : 'closed');
  } catch {
    // Without storage the bar still opens and closes. It only forgets.
  }
}

function useNarrow(): boolean {
  const [narrow, setNarrow] = useState(() => window.matchMedia?.(NARROW).matches ?? false);
  useEffect(() => {
    const query = window.matchMedia?.(NARROW);
    if (!query) return;
    const update = () => setNarrow(query.matches);
    query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, []);
  return narrow;
}

function isHere(place: Place, pathname: string): boolean {
  const section = place.section ?? place.to;
  return pathname === section || pathname.startsWith(`${section}/`);
}

function Item({ place, wide, here }: { place: Place; wide: boolean; here: boolean }) {
  const Icon = place.icon;
  const look = barItem(wide, here);
  const content = (
    <>
      <span className={look.pill}>
        <Icon aria-hidden="true" size={20} strokeWidth={1.8} />
      </span>
      <span>{wide ? (place.wideLabel ?? place.label) : place.label}</span>
      {place.external && wide && <ExternalLink aria-hidden="true" size={14} className="ml-auto text-faint" />}
    </>
  );
  const className = look.item;

  if (place.external) {
    return (
      <a className={className} href={place.to} target="_blank" rel="noopener noreferrer">
        {content}
        <span className="sr-only"> (opens in a new tab)</span>
      </a>
    );
  }
  return (
    <Link className={className} to={place.to} aria-current={here ? 'page' : undefined}>
      {content}
    </Link>
  );
}

function Items({ wide, pathname, accountSide }: { wide: boolean; pathname: string; accountSide?: 'top' }) {
  return (
    <>
      {places.filter((place) => !place.bottom).map((place) => (
        <Item key={place.to} place={place} wide={wide} here={isHere(place, pathname)} />
      ))}
      <div className="min-h-3 grow" />
      {places.filter((place) => place.bottom).map((place) => (
        <Item key={place.to} place={place} wide={wide} here={!place.external && isHere(place, pathname)} />
      ))}
      <Account wide={wide} side={accountSide} />
    </>
  );
}

function Logo() {
  return (
    <Link to="/explore/tools" aria-label="BioChef" className={`flex h-12 items-center rounded-lg ${focusRing}`}>
      <img src={logo} alt="" className="block h-10 w-auto" />
    </Link>
  );
}

const iconButton = `m-0 inline-flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-[10px] border-0 bg-transparent p-0 text-soft hover:bg-line-soft hover:text-ink ${focusRing}`;

// On a narrow screen: one row, with where you are, and a menu that opens the wide bar over the page.
function Row({ pathname }: { pathname: string }) {
  const [open, setOpen] = useState(false);
  useEffect(() => setOpen(false), [pathname]);
  const here = places.find((place) => !place.external && isHere(place, pathname));
  return (
    <header id="bar" className="box-border flex h-14 w-full items-center gap-2.5 border-0 border-b border-solid border-line-soft bg-rail pr-1.5 pl-3 font-sans">
      <Link to="/explore/tools" aria-label="BioChef" className={`flex size-9 shrink-0 items-center justify-center rounded-[10px] bg-brand ${focusRing}`}>
        <img src={mark} alt="" className="block h-[23px] w-auto" />
      </Link>
      <span className="min-w-0 grow truncate text-[17px] leading-6 font-semibold text-ink">{here?.label ?? 'BioChef'}</span>
      <Dialog.Root open={open} onOpenChange={(next) => setOpen(next)}>
        <Dialog.Trigger aria-label="Menu" className={iconButton}>
          <Menu aria-hidden="true" size={22} strokeWidth={1.8} />
        </Dialog.Trigger>
        <Dialog.Portal>
          <Dialog.Backdrop className="fixed inset-0 z-40 bg-ink/40" />
          <Dialog.Popup aria-label="Menu" className="fixed inset-y-0 left-0 z-50 box-border w-[300px] max-w-[86vw] overflow-y-auto bg-rail px-3 pt-1 pb-4 font-sans outline-none">
            {/* Choosing the place where you already are closes it too. */}
            <nav aria-label="Main" onClick={(event) => (event.target as Element).closest('a') && setOpen(false)} className="flex min-h-full flex-col gap-0.5">
              <div className="mb-2.5 flex items-center justify-between pl-1">
                <Logo />
                <Dialog.Close aria-label="Close the menu" className={iconButton}>
                  <X aria-hidden="true" size={20} strokeWidth={1.8} />
                </Dialog.Close>
              </div>
              {/* Beside the bar there is no room on a phone, and a menu that sticks out makes the whole page wider. */}
              <Items wide pathname={pathname} accountSide="top" />
            </nav>
          </Dialog.Popup>
        </Dialog.Portal>
      </Dialog.Root>
    </header>
  );
}

// The bar on the left, and a row at the top on a narrow screen. It tells the
// rest of the page how much room it takes through two CSS variables.
export function Bar() {
  const [open, setOpen] = useState(storedOpen);
  const narrow = useNarrow();
  const { pathname } = useLocation();

  useLayoutEffect(() => {
    const root = document.documentElement.style;
    root.setProperty('--bar-width', narrow ? '0px' : `${open ? 264 : 88}px`);
    // dvh, because on a phone 100vh also counts what the browser's own bar covers.
    root.setProperty('--page-height', narrow ? 'calc(100dvh - 56px)' : '100dvh');
  }, [narrow, open]);

  const toggle = () => {
    storeOpen(!open);
    setOpen(!open);
  };
  const toggleLabel = open ? 'Collapse the menu' : 'Expand the menu';

  return (
    <>
      <button
        type="button"
        onClick={() => document.getElementById(PAGE_ID)?.focus()}
        className={`sr-only cursor-pointer rounded-lg border border-solid border-line bg-white font-sans text-[15px] leading-5 font-medium text-ink focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:inline-flex focus:min-h-11 focus:items-center focus:px-[18px] ${focusRing}`}
      >
        Skip to the page
      </button>
      {narrow ? (
        <Row pathname={pathname} />
      ) : (
        <nav
          id="bar"
          aria-label="Main"
          className={`fixed inset-y-0 left-0 z-20 box-border flex flex-col gap-0.5 overflow-x-hidden overflow-y-auto border-0 border-r border-solid border-line-soft bg-rail py-4 font-sans transition-[width] duration-[180ms] motion-reduce:transition-none ${
            open ? 'w-[264px] items-stretch px-3' : 'w-[88px] items-center px-2'
          }`}
        >
          <div className={`mb-2.5 flex items-center ${open ? 'justify-between pl-1' : 'flex-col gap-1.5'}`}>
            {open ? (
              <Logo />
            ) : (
              <Link to="/explore/tools" aria-label="BioChef" className={`flex size-12 items-center justify-center rounded-[14px] bg-brand ${focusRing}`}>
                <img src={mark} alt="" className="block h-[30px] w-auto" />
              </Link>
            )}
            <button type="button" aria-controls="bar" aria-expanded={open} aria-label={toggleLabel} title={toggleLabel} onClick={toggle} className={iconButton}>
              {open ? <PanelLeftClose aria-hidden="true" size={20} strokeWidth={1.8} /> : <PanelLeftOpen aria-hidden="true" size={20} strokeWidth={1.8} />}
            </button>
          </div>
          <Items wide={open} pathname={pathname} />
        </nav>
      )}
    </>
  );
}
