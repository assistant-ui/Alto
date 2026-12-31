import { useEffect, useRef, useState } from "react";
import { openSignIn, type AddTarget, type SignIn, type SignInSays } from "./connections-account";

/**
 * The sign-in a form adds a connection with (openSignIn): one at a time, and it ends with the form. `phase`: it is open in its
 * window, that window seems closed, or nothing stops it any more, as it is being finished or cancelled. `cancel` throws where it isn't sure
 * that nothing is added: the sign-in is still open then.
 */
export function useSignIn() {
  const [phase, setPhase] = useState<"open" | SignInSays>();
  const now = useRef<SignIn>(undefined);
  useEffect(() => () => void now.current?.cancel().catch(() => {}), []);
  return {
    phase,
    async add(target: AddTarget, signIn?: string, host?: string): Promise<{ id: string }> {
      // The sign-in host the form named: the cloud refuses a server that now sends the person elsewhere.
      now.current = openSignIn({ ...target, ...(signIn ? { signIn } : {}) }, host, setPhase);
      setPhase("open");
      try {
        return await now.current.done;
      } finally {
        now.current = undefined;
        setPhase(undefined);
      }
    },
    async cancel(): Promise<void> {
      const it = now.current;
      // Asked once: leaving after that asks nothing more.
      now.current = undefined;
      setPhase("finishing");
      try {
        await it?.cancel();
      } catch (e) {
        setPhase((is) => is && "open");
        throw e;
      }
    },
  };
}
