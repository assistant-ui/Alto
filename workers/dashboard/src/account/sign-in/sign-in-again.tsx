import { useState } from "react";
import { renewSignIn } from "../connections/connections-account";
import { Button, ghostButton } from "../../components/button";
import { agentsError } from "../../components/looks";

/** Sign in again for a connection whose sign-in stopped working: the new one takes the old one's place (renewSignIn).
 * `where`: the personal host it is on; none: Alto's. `over`: the sign-in is known to have ended, so it stands out. */
export function SignInAgain({ connection, where, over, before, after, onDone }: { connection: string; where?: string; over?: true; before: string; after: string; onDone?: () => void }) {
  const [state, setState] = useState<{ busy?: true; done?: true; error?: string }>({});
  const start = () => {
    const popup = window.open("about:blank", "_blank", "popup,width=520,height=720");
    if (!popup) return setState({ error: "Your browser blocked the sign-in window." });
    setState({ busy: true });
    void renewSignIn(connection, popup, where).then(() => (setState({ done: true }), onDone?.()), (e: Error) => setState({ error: e.message }));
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
