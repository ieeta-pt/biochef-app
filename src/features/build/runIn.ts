// What the builder offers for running in a study: nothing without studies in the settings, and a
// sign-in first without an account.
export const RUN_IN = 'Run in a study';
export const SIGN_IN_TO_RUN = 'Sign in to run in a study';

export const runInLabel = ({ studies, signedIn }: { studies: boolean; signedIn: boolean }) => (!studies ? null : signedIn ? RUN_IN : SIGN_IN_TO_RUN);
