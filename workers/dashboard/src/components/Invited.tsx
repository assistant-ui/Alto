import { useEffect, useRef, useState } from "react";
import { useLocation } from "react-router";
import { useArmed } from "./useArmed";
import { answerInvite, invites, type Invite } from "../lib/cloud";
import { dropLiveWorkersCache } from "../lib/backend";
import { ghostButton } from "./Button";

const invitedError = "error [.popover.tab-tools_p&]:m-1 [.popover.tab-tools_&]:rounded-sm [.popover.tab-tools_p&]:text-danger [.popover.tab-tools_&]:bg-danger-soft text-danger mt-3 mx-0 mb-0 basis-full [.home-invited_&]:mt-0 [.home-invited_&]:mx-3 [.home-invited_&]:mb-2 [.home-invited_&]:text-ui";

const AS = { editor: "an editor", viewer: "a viewer" } as const;

/**
 * Home's Invited: files someone with no link to this person yet shared with them (workers/cloud/worker.ts
 * #sendInvite), each with who invited them and as what. Nothing of the file opens until they accept; Decline ends it
 * for both sides. None to show (or no cloud here): nothing at all. An accepted file opens, as a joined one does: by the
 * opener `onAccept` gives at the press, from the page it was pressed on. Of several accepted before one has opened, the last.
 */
export function Invited({ account, onAccept }: { account: string; onAccept: () => (i: Invite, last: () => boolean) => Promise<void> }) {
  const [list, setList] = useState<Invite[]>([]);
  const [busy, setBusy] = useState<Record<string, "answering" | "opening">>({});
  const accepted = useRef(0);
  /** The invites answered here: a read begun before an answer landed doesn't bring its row back. */
  const answeredHere = useRef(new Set<string>());
  // Another for each open of Home, the one from an invite's notice while Home shows too.
  const { key: visit } = useLocation();
  // Accept gives access: armed only once the person can have seen it, as a permission's yes is.
  const armed = useArmed();
  const [error, setError] = useState<{ key: string; message: string } | null>(null);
  const keyOf = (i: Invite) => `${i.app} ${i.id}`;

  useEffect(() => {
    // Signed out there are none to ask for (the cloud answers 401).
    if (account !== "signed-in") return setList([]);
    let live = true;
    const read = () =>
      void invites().then(
        (l) => live && setList(l.filter((i) => !answeredHere.current.has(`${keyOf(i)} ${i.at}`))),
        // What was listed stays: answering one says what is wrong.
        () => {},
      );
    read();
    // Back on this window, from the notice that says one came, say.
    window.addEventListener("focus", read);
    return () => {
      live = false;
      window.removeEventListener("focus", read);
    };
  }, [account, visit]);

  // With the last one gone, why it didn't open still shows.
  if (list.length === 0 && !error) return null;

  const answer = async (i: Invite, accept: boolean) => {
    const key = keyOf(i);
    const mine = accept ? ++accepted.current : 0;
    const open = accept ? onAccept() : undefined;
    setBusy((b) => ({ ...b, [key]: "answering" }));
    setError(null);
    let answered = false;
    try {
      await answerInvite(i, accept);
      answered = true;
      answeredHere.current.add(`${key} ${i.at}`);
      if (open) {
        // The app's file list is read again, not its 5 s memo, so Home's relist shows the file.
        dropLiveWorkersCache(i.app);
        setBusy((b) => ({ ...b, [key]: "opening" }));
        await open(i, () => mine === accepted.current).catch((e: unknown) => {
          throw new Error(`You're on ${i.title ?? "the file"} now, but it didn't open: ${e instanceof Error ? e.message : String(e)}`, { cause: e });
        });
      }
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      setError({ key, message });
      // Withdrawn or expired meanwhile, or accepted and not opened: it goes from the list, with why. Any other stays, to answer again.
      if (!answered && (e as { code?: string }).code !== "no-invite") return;
    } finally {
      setBusy(({ [key]: _, ...b }) => b);
    }
    setList((l) => l.filter((x) => keyOf(x) !== key));
  };

  return (
    // Home's Invited: shares waiting on the person's answer, above their apps and files.
    <section className="home-invited my-6 mx-0 [&_h3]:mt-0 [&_h3]:mx-0 [&_h3]:mb-2 [&_h3]:text-ui [&_h3]:font-book [&_h3]:text-muted-foreground" aria-labelledby="home-invited-title">
      <h3 id="home-invited-title">Invited</h3>
      <ul className="files list-none m-0 p-0" aria-label="Invited">
        {list.map((i) => {
          const key = keyOf(i);
          const title = i.title ?? "A file";
          return (
            // A row's error wraps under it.
            <li key={key} className="file-row flex items-center gap-1 rounded-sm hover:bg-subtle flex-wrap [-webkit-touch-callout:none] select-none" data-invite={key}>
              <span className="file-row-open cursor-default focus-visible:[box-shadow:0_0_0_2px_var(--muted)] [&_.icon-tile]:rounded-[24%] [&_.icon-tile.monogram]:text-body">
                <span className="file-row-text min-w-0 grid">
                  <span className="file-row-title overflow-hidden text-ellipsis whitespace-nowrap text-ui font-normal">{title}</span>
                  <span className="file-row-meta overflow-hidden text-ellipsis whitespace-nowrap text-caption text-muted-foreground">
                    {i.byHandle ? `@${i.byHandle}` : "Someone"} invited you as {AS[i.role]}
                  </span>
                </span>
              </span>
              <span className="home-invited-actions flex gap-1.5 pr-2">
                <button type="button" disabled={!armed || !!busy[key]} onClick={() => armed && void answer(i, true)} aria-label={`Accept ${title}`}>
                  {busy[key] === "opening" ? "Opening…" : "Accept"}
                </button>
                <button type="button" className={ghostButton} disabled={!!busy[key]} onClick={() => void answer(i, false)} aria-label={`Decline ${title}`}>
                  Decline
                </button>
              </span>
              {error?.key === key && (
                <p className={invitedError} role="alert">
                  {error.message}
                </p>
              )}
            </li>
          );
        })}
      </ul>
      {error && !list.some((i) => keyOf(i) === error.key) && (
        <p className={invitedError} role="alert">
          {error.message}
        </p>
      )}
    </section>
  );
}
