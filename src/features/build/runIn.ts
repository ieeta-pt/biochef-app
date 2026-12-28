import { startLogin } from '../../services/login/login';
import { RUN } from '../../services/share';

// What the builder offers for running in a study: nothing without studies in the settings, and a
// sign-in first without an account.
export const RUN_IN = 'Run in a study';
export const SIGN_IN_TO_RUN = 'Sign in to run in a study';

export const runInLabel = ({ studies, signedIn }: { studies: boolean; signedIn: boolean }) => (!studies ? null : signedIn ? RUN_IN : SIGN_IN_TO_RUN);

// To the page that runs it, with the block chosen on the canvas, which says which workflow. Without a
// session it goes by LS Login first, and the block goes with it.
export const goToRun = async (signedIn: boolean, block: string | null, navigate: (to: string, options: { state: unknown }) => void): Promise<void> =>
  signedIn ? navigate('/build/run', { state: { block } }) : startLogin({ returnTo: '/build/run', then: { kind: RUN, block } });
