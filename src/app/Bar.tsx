import { ExternalLink, PanelLeftClose, PanelLeftOpen } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { focusRing } from '../ui/focus';
import mark from './logo/BioChefMark.svg';
import logo from './logo/BioChefTeal.svg';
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
  const look = wide
    ? `min-h-11 w-full flex-row gap-3 px-3 text-[15px] leading-5 ${here ? 'bg-tint-strong text-deep' : 'text-soft hover:bg-line-soft'}`
    : `w-[72px] flex-col gap-1 pt-1 pb-1.5 text-center text-xs leading-4 ${here ? 'font-semibold text-ink' : 'text-soft'}`;
  const pill = wide
    ? 'size-6'
    : `h-8 w-14 rounded-2xl ${here ? 'bg-tint-on text-deep' : 'group-hover:bg-line-soft'}`;
  const content = (
    <>
      <span className={`flex shrink-0 items-center justify-center ${pill}`}>
        <Icon aria-hidden="true" size={20} strokeWidth={1.8} />
      </span>
      <span>{wide ? (place.wideLabel ?? place.label) : place.label}</span>
      {place.external && wide && <ExternalLink aria-hidden="true" size={14} className="ml-auto text-faint" />}
    </>
  );
  const className = `group box-border flex items-center rounded-xl font-sans font-medium no-underline ${look} ${focusRing}`;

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

// The bar on the left, and a row at the top on a narrow screen. It tells the
// rest of the page how much room it takes through two CSS variables.
export function Bar() {
  const [open, setOpen] = useState(storedOpen);
  const narrow = useNarrow();
  const { pathname } = useLocation();
  const nav = useRef<HTMLElement>(null);
  const wide = open && !narrow;

  useLayoutEffect(() => {
    const root = document.documentElement.style;
    root.setProperty('--bar-width', narrow ? '0px' : `${open ? 264 : 88}px`);
    if (!narrow || !nav.current) {
      root.setProperty('--page-height', '100vh');
      return;
    }
    const row = nav.current;
    const update = () => root.setProperty('--page-height', `calc(100vh - ${row.offsetHeight}px)`);
    update();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(update);
    observer?.observe(row);
    return () => observer?.disconnect();
  }, [narrow, open]);

  const toggle = () => {
    storeOpen(!open);
    setOpen(!open);
  };
  const toggleLabel = open ? 'Collapse the menu' : 'Expand the menu';
  const layout = narrow
    ? 'relative w-full flex-row flex-wrap items-center gap-1 border-b p-2'
    : `fixed inset-y-0 left-0 z-20 flex-col gap-0.5 border-r py-4 transition-[width] duration-[180ms] motion-reduce:transition-none ${
        wide ? 'w-[264px] items-stretch px-3' : 'w-[88px] items-center px-2'
      }`;

  return (
    <>
      <button
        type="button"
        onClick={() => document.getElementById(PAGE_ID)?.focus()}
        className={`sr-only cursor-pointer rounded-lg border border-solid border-line bg-white font-sans text-[15px] leading-5 font-medium text-ink focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:inline-flex focus:min-h-11 focus:items-center focus:px-[18px] ${focusRing}`}
      >
        Skip to the page
      </button>
      <nav
        id="bar"
        ref={nav}
        aria-label="Main"
        className={`box-border flex overflow-x-hidden overflow-y-auto border-0 border-solid border-line-soft bg-rail font-sans ${layout}`}
      >
        <div className={`flex items-center ${narrow ? 'mr-2' : wide ? 'mb-2.5 justify-between pl-1' : 'mb-2.5 flex-col gap-1.5'}`}>
          {wide ? (
            <Link to="/explore/tools" aria-label="BioChef" className={`flex h-12 items-center rounded-lg ${focusRing}`}>
              <img src={logo} alt="" className="block h-10 w-auto" />
            </Link>
          ) : (
            <Link to="/explore/tools" aria-label="BioChef" className={`flex size-12 items-center justify-center rounded-[14px] bg-brand ${focusRing}`}>
              <img src={mark} alt="" className="block h-[30px] w-auto" />
            </Link>
          )}
          {!narrow && (
            <button
              type="button"
              aria-controls="bar"
              aria-expanded={open}
              aria-label={toggleLabel}
              title={toggleLabel}
              onClick={toggle}
              className={`m-0 inline-flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-[10px] border-0 bg-transparent p-0 text-soft hover:bg-line-soft hover:text-ink ${focusRing}`}
            >
              {open ? <PanelLeftClose aria-hidden="true" size={20} strokeWidth={1.8} /> : <PanelLeftOpen aria-hidden="true" size={20} strokeWidth={1.8} />}
            </button>
          )}
        </div>
        {places.filter((place) => !place.bottom).map((place) => (
          <Item key={place.to} place={place} wide={wide} here={isHere(place, pathname)} />
        ))}
        {!narrow && <div className="min-h-3 grow" />}
        {places.filter((place) => place.bottom).map((place) => (
          <Item key={place.to} place={place} wide={wide} here={!place.external && isHere(place, pathname)} />
        ))}
      </nav>
    </>
  );
}
