import { useEffect, useState } from "react";
import { useArmed } from "./useArmed";
import { answerInvite, invites, type Invite } from "../lib/cloud";
import { dropLiveWorkersCache } from "../lib/backend";

const AS = { editor: "an editor", viewer: "a viewer" } as const;

/**
 * Home's Invited: files someone with no link to this person yet shared with them (workers/cloud/worker.ts
 * #sendInvite), each with who invited them and as what. Nothing of the file opens until they accept; Decline ends it
 * for both sides. None to show (or no cloud here): nothing at all.
 */
export function Invited({ account, onAccepted }: { account: unknown; onAccepted: () => void }) {
  const [list, setList] = useState<Invite[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  // Accept gives access: armed only once the person can have seen it, as a permission's yes is.
  const armed = useArmed();
  const [error, setError] = useState<{ key: string; message: string } | null>(null);
  const keyOf = (i: Invite) => `${i.app} ${i.id}`;

  useEffect(() => {
    let live = true;
    void invites().then(
      (l) => live && setList(l),
      () => live && setList([]),
    );
    return () => {
      live = false;
    };
  }, [account]);

  if (list.length === 0) return null;

  const answer = async (i: Invite, accept: boolean) => {
    const key = keyOf(i);
    setBusy(key);
    setError(null);
    try {
      await answerInvite(i, accept);
      setList((l) => l.filter((x) => keyOf(x) !== key));
      if (accept) {
        // The app's file list is read again, not its 5 s memo, so Home's relist shows the file.
        dropLiveWorkersCache(i.app);
        onAccepted();
      }
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      // Withdrawn or expired meanwhile: it goes from the list, with why.
      if ((e as { code?: string }).code === "no-invite") setList((l) => l.filter((x) => keyOf(x) !== key));
      setError({ key, message });
    } finally {
      setBusy(null);
    }
  };

  return (
    <section className="home-invited" aria-labelledby="home-invited-title">
      <h3 id="home-invited-title">Invited</h3>
      <ul className="files" aria-label="Invited">
        {list.map((i) => {
          const key = keyOf(i);
          const title = i.title ?? "A file";
          return (
            <li key={key} className="file-row" data-invite={key}>
              <span className="file-row-open">
                <span className="file-row-text">
                  <span className="file-row-title">{title}</span>
                  <span className="file-row-meta">
                    {i.byHandle ? `@${i.byHandle}` : "Someone"} invited you as {AS[i.role]}
                  </span>
                </span>
              </span>
              <span className="home-invited-actions">
                <button type="button" disabled={!armed || busy === key} onClick={() => armed && void answer(i, true)} aria-label={`Accept ${title}`}>
                  Accept
                </button>
                <button type="button" className="ghost" disabled={busy === key} onClick={() => void answer(i, false)} aria-label={`Decline ${title}`}>
                  Decline
                </button>
              </span>
              {error?.key === key && (
                <p className="error" role="alert">
                  {error.message}
                </p>
              )}
            </li>
          );
        })}
      </ul>
      {error && !list.some((i) => keyOf(i) === error.key) && (
        <p className="error" role="alert">
          {error.message}
        </p>
      )}
    </section>
  );
}
