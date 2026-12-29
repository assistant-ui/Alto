import { useEffect, useRef, useState } from "react";
import { useLocation } from "react-router";
import { finishSignIn } from "../account/connections/connections-account";
import { settingsDialog, settingsHint } from "../components/looks";

/**
 * /settings/connections: where a custom connection's own server sends the sign-in window back (Alto's Add connection
 * dialog opened it). It adds the connection, tells the dialog's window, and closes.
 */
export function ConnectionSignIn() {
  const location = useLocation();
  const [done, setDone] = useState<{ ok: boolean; message: string }>();
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void finishSignIn(new URLSearchParams(location.search)).then((r) => {
      setDone(r);
      if (r.ok) window.close();
    });
  }, [location.search]);
  return (
    <div className={`page w-full max-w-180 my-0 mx-auto py-12 px-4 ${settingsDialog}`}>
      <h1>Connections</h1>
      <p className={settingsHint} role="status">
        {done ? done.message : "Finishing the sign-in…"}
      </p>
    </div>
  );
}
