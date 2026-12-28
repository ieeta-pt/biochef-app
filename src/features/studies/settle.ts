import { act } from '@testing-library/react';

// For the tests of the pages. The signatures are checked outside this thread and take as long as they
// take, and what React draws after one can start others, so this goes on until nothing new starts.
let started = 0;
let working = 0;
for (const name of ['digest', 'exportKey', 'generateKey', 'importKey', 'sign', 'verify'] as const) {
  const real = crypto.subtle[name].bind(crypto.subtle) as (...args: unknown[]) => Promise<unknown>;
  Object.defineProperty(crypto.subtle, name, {
    configurable: true,
    writable: true,
    value: async (...args: unknown[]) => {
      started++;
      working++;
      try {
        return await real(...args);
      } finally {
        working--;
      }
    },
  });
}

const turn = () => new Promise((resolve) => setTimeout(resolve, 0));

export async function settle(): Promise<void> {
  for (let quiet = 0; quiet < 3; ) {
    const before = started;
    // React draws when each act ends.
    await act(async () => {
      do await turn();
      while (working > 0);
    });
    quiet = started === before ? quiet + 1 : 0;
  }
}
