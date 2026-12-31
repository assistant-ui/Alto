import { useRef, useState } from "react";
import { openSignIn } from "../connections/connections-account";
import { Button, ghostButton } from "../../components/button";
import { agentsError } from "../../components/looks";

/** Sign in again for a connection whose sign-in stopped working: the new one takes the old one's place (openSignIn).
 * `where`: the personal host it is on; none: Alto's. `over`: the sign-in is known to have ended, so it stands out. */
export function SignInAgain({ connection, where, over, before, after, onDone }: { connection: string; where?: string; over?: true; before: string; after: string; onDone?: () => void }) {
  const [state, setState] = useState<{ busy?: true; done?: true; error?: string }>({});
  const turn = useRef(0);
  const start = async () => {
    const mine = ++turn.current;
    setState({ busy: true });
    try {
      await openSignIn({ renew: connection }, where, (says) => {
        if (mine === turn.current) setState({ busy: says === "finishing" || undefined });
      }).done;
    } catch (e) {
      if (mine === turn.current) setState({ error: (e as Error).message });
      return;
    }
    // A window that seemed closed can still finish. Once either succeeds, neither can undo it.
    turn.current++;
    setState({ done: true });
    onDone?.();
  };
  return (
    <>
      {over ? <span className="text-foreground">{state.done ? after : before}</span> : state.done ? after : before}{" "}
      {over ? (
        <Button type="button" className="secondary text-foreground md:ml-1 max-md:mt-1" disabled={state.busy} onClick={start}>
          Sign in again
        </Button>
      ) : (
        <button type="button" className={ghostButton} disabled={state.busy} onClick={start}>
          Sign in again
        </button>
      )}
      {state.error && <span className={agentsError} role="alert">{state.error}</span>}
    </>
  );
}
