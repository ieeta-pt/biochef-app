import { Suspense, lazy, useEffect } from 'react';
import type { ReactNode } from 'react';
import { Link, Navigate, Route, Routes, useParams } from 'react-router-dom';
import { focusRing } from '../ui/focus';
import { Page } from '../ui/Page';
import { Spinner } from '../ui/Spinner';
import { settings } from '../services/settings';
import InviteLink from '../features/studies/InviteLink';
import { openedInvitation } from '../services/studies/opened';
import { RequiresAccount } from './NeedsAccount';

const ExplorePage = lazy(() => import('../features/explore/ExplorePage'));
const BuildPage = lazy(() => import('./BuildPage'));
const AboutPage = lazy(() => import('./About'));
const AccountPage = lazy(() => import('../features/account/AccountPage'));
const DataYouCanUse = lazy(() => import('../features/studies/DataYouCanUse'));
const StudiesPage = lazy(() => import('../features/studies/StudiesPage'));
const StudyPage = lazy(() => import('../features/studies/StudyPage'));
const NewStudyPage = lazy(() => import('../features/studies/NewStudyPage'));
const RunPage = lazy(() => import('../features/studies/RunPage'));
const INVITED = {
  title: 'Someone invites you to a study on BioChef',
  why: 'The invitation says what the study is for, who proposes it and which data it uses. Sign in with LS Login to read it, and then accept or decline.',
  action: 'Sign in to read it',
};

const UiGallery = process.env.NODE_ENV === 'production' ? null : lazy(() => import('./UiGallery'));

// Names the tab, and waits for the page to load.
function Screen({ name, children }: { name: string; children: ReactNode }) {
  useEffect(() => {
    document.title = `${name} · BioChef`;
  }, [name]);
  return (
    <Suspense
      fallback={
        <div className="flex h-[var(--page-height)] items-center justify-center">
          <Spinner label="Loading the page" />
        </div>
      }
    >
      {children}
    </Suspense>
  );
}

function NotFound() {
  return (
    <Page title="This page does not exist">
      <Link to="/build" className={`rounded-sm font-sans font-medium text-action-dark underline underline-offset-3 ${focusRing}`}>
        Open the Builder
      </Link>
    </Page>
  );
}

export function AppRoutes() {
  return (
    <Routes>
      <Route path="/" element={<Navigate to="/explore/tools" replace />} />
      <Route path="/explore" element={<Navigate to="/explore/tools" replace />} />
      <Route path="/explore/tools/*" element={<Screen name="Tools"><ExplorePage /></Screen>} />
      <Route path="/explore/data/*" element={<Screen name="Nodes and data"><ExplorePage /></Screen>} />
      <Route path="/explore/tools/:id/try" element={<TryInTheBuilder />} />
      <Route path="/build" element={<Screen name="Builder"><BuildPage /></Screen>} />
      <Route path="/workflow" element={<Navigate to="/build" replace />} />
      {/* A server without studies has no account to sign in to, and no page that speaks of one. */}
      {settings().studies && (
        <>
          <Route
            path="/account"
            element={
              <Screen name="Account">
                <RequiresAccount title="Account" why="Sign in to see your profile and your keys.">
                  <AccountPage data={<Suspense fallback={<Spinner label="Reading your studies" />}><DataYouCanUse /></Suspense>} />
                </RequiresAccount>
              </Screen>
            }
          />
          <Route path="/studies" element={<Screen name="Studies"><RequiresAccount {...(openedInvitation.read() ? INVITED : {})}><StudiesPage /></RequiresAccount></Screen>} />
          <Route path="/invite/:id/:secret" element={<InviteLink />} />
          <Route path="/studies/new" element={<Screen name="New study"><RequiresAccount><NewStudyPage /></RequiresAccount></Screen>} />
          <Route path="/build/run" element={<Screen name="Run"><RunPage /></Screen>} />
          <Route path="/studies/:id/run/:digest" element={<Screen name="Run"><RequiresAccount><RunPage /></RequiresAccount></Screen>} />
          <Route path="/studies/:id/*" element={<Screen name="Study"><RequiresAccount><StudyPage /></RequiresAccount></Screen>} />
        </>
      )}
      <Route path="/about" element={<Screen name="About"><AboutPage /></Screen>} />
      {UiGallery && <Route path="/ui" element={<Screen name="Components"><UiGallery /></Screen>} />}
      <Route path="*" element={<Screen name="Page not found"><NotFound /></Screen>} />
    </Routes>
  );
}

// Trying a tool happens in the builder, on example data. The old address still leads there.
function TryInTheBuilder() {
  const { id = '' } = useParams();
  return <Navigate replace to={`/build?tool=${encodeURIComponent(id)}&try=1`} />;
}
