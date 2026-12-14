// "Connect <host>" (dbat.ts connectHost): how long the shell waits for a host's broker after the person signed in there.

/**
 * What the broker said once the person is back from the host's sign-in: `signedIn` resolves when the sign-in window
 * came back (true) or was closed (false), however long the person takes there. Only then does the broker ask again
 * (DbatBroker.signIn reloads it), so only then does `listen` start waiting for its word, for at most `waitMs`.
 */
export async function wordAfterSignIn<W>(signedIn: Promise<boolean>, listen: (said: (word: W) => void) => void, waitMs: number): Promise<W | "closed" | "timeout"> {
  if (!(await signedIn)) return "closed";
  return new Promise((done) => {
    const timer = setTimeout(() => done("timeout"), waitMs);
    listen((word) => {
      clearTimeout(timer);
      done(word);
    });
  });
}
