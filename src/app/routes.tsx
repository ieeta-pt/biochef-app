import { Suspense, lazy, useEffect } from 'react';
import type { ReactNode } from 'react';
import { Link, Navigate, Route, Routes, useParams } from 'react-router-dom';
import { focusRing } from '../ui/focus';
import { Page } from '../ui/Page';
import { Spinner } from '../ui/Spinner';
import { settings } from '../services/settings';
import { RequiresAccount } from './NeedsAccount';

const ExplorePage = lazy(() => import('../features/explore/ExplorePage'));
const BuildPage = lazy(() => import('./BuildPage'));
const AboutPage = lazy(() => import('../pages/AboutPage'));
const AccountPage = lazy(() => import('../features/account/AccountPage'));
const StudiesPage = lazy(() => import('../features/studies/StudiesPage'));
const StudyPage = lazy(() => import('../features/studies/StudyPage'));
const NewStudyPage = lazy(() => import('../features/studies/NewStudyPage'));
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
      <Route path="/explore/tools/*" element={<Screen name="Tools"><ExplorePage /></Screen>} />
      <Route path="/explore/data/*" element={<Screen name="Nodes and data"><ExplorePage /></Screen>} />
      <Route path="/explore/tools/:id/try" element={<TryInTheBuilder />} />
      <Route path="/build" element={<Screen name="Builder"><BuildPage /></Screen>} />
      <Route path="/workflow" element={<Navigate to="/build" replace />} />
      <Route
        path="/account"
        element={
          <Screen name="Account">
            <RequiresAccount title="Account" why="Sign in to see your profile and your keys.">
              <AccountPage />
            </RequiresAccount>
          </Screen>
        }
      />
      {settings().studies && (
        <>
          <Route path="/studies" element={<Screen name="Studies"><RequiresAccount><StudiesPage /></RequiresAccount></Screen>} />
          <Route path="/studies/new" element={<Screen name="New study"><RequiresAccount><NewStudyPage /></RequiresAccount></Screen>} />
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
