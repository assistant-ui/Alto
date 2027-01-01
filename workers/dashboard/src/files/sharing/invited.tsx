import { useEffect, useRef, useState } from "react";
import { useLocation } from "react-router";
import { useArmed } from "../../components/use-armed";
import { onAnswered } from "./answered";
import { answerInvite, invites, type Invite } from "./invitations";
import { dropLiveWorkersCache } from "../../runtime/live-workers/cache";
import { ghostButton } from "../../components/button";
import { LeftDialog, TakeOverDialog, useHandOverAsks } from "./hand-over-dialogs";
import type { HandOverAsk } from "./hand-over";
import { shortDayTime } from "alto-ui/by-day";
import { Name } from "../../components/file-name";
import { personNow } from "../../account/session";
import { personStore } from "../../account/person-here";

const invitedError = "error text-danger mt-3 mx-0 mb-0 basis-full [.home-invited_&]:mt-0 [.home-invited_&]:mx-3 [.home-invited_&]:mb-2 [.home-invited_&]:text-ui";

/** As last read, so that they are there as Alto starts and Home doesn't move down for them. */
const kept = personStore<Invite[]>("alto:invited", (was) => (Array.isArray(was) ? (was as Invite[]) : undefined));

const AS = { editor: "an editor", viewer: "a viewer" } as const;

/** Gives access, so it is armed only once the person can have seen it where it is, as a permission's yes is. */
function Accept({ title, busy, onAccept }: { title: string; busy?: "answering" | "opening"; onAccept: () => void }) {
  const armed = useArmed();
  return (
    <button type="button" disabled={!armed || !!busy} onClick={() => armed && onAccept()} aria-label={`Accept ${title}`}>
      {busy === "opening" ? "Opening…" : "Accept"}
    </button>
  );
}

/**
 * Home's Invited: files someone with no link to this person yet shared with them (workers/cloud/worker.ts
 * #sendInvite), each with who invited them and as what. Nothing of the file opens until they accept; Decline ends it
 * for both sides. None to show (or no cloud here): nothing at all. An accepted file opens, as a joined one does: by the
 * opener `onAccept` gives at the press, from the page it was pressed on. Of several accepted before one has opened, the last.
 */
export function Invited({ account, onAccept }: { account: string; onAccept: () => (i: Invite, last: () => boolean) => Promise<void> }) {
  const [list, setList] = useState<Invite[]>(() => kept.read() ?? []);
  const [busy, setBusy] = useState<Record<string, "answering" | "opening">>({});
  const accepted = useRef(0);
  /** The invites answered here: a read begun before an answer landed doesn't bring its row back. */
  const answeredHere = useRef(new Set<string>());
  // Another for each open of Home, the one from an invite's notice while Home shows too.
  const { key: visit } = useLocation();
  const [error, setError] = useState<{ key: string; message: string } | null>(null);
  const keyOf = (i: Invite) => `${i.app} ${i.id}`;
  // Files somebody asks them to take over (hand-over.ts), above the invites.
  const [asks, answeredAsk, acceptedAsk] = useHandOverAsks(account, visit);
  const [taking, setTaking] = useState<HandOverAsk>();

  useEffect(() => {
    // Signed out there are none to ask for (the cloud answers 401).
    if (account === "loading") return;
    if (account !== "signed-in") return setList([]);
    let live = true;
    const read = () =>
      void invites().then(
        (l) => {
          if (!live) return;
          const open = l.filter((i) => !answeredHere.current.has(`${keyOf(i)} ${i.at}`));
          known.current = true;
          setList(open);
        },
        // What was listed stays: answering one says what is wrong.
        () => {},
      );
    read();
    // Back on this window, from the notice that says one came, say, or back online.
    window.addEventListener("focus", read);
    window.addEventListener("online", read);
    const off = onAnswered(read);
    return () => {
      live = false;
      off();
      window.removeEventListener("focus", read);
      window.removeEventListener("online", read);
    };
  }, [account, visit]);

  /** They were read here: an answer takes one from what is kept too. */
  const known = useRef(false);
  useEffect(() => {
    const who = personNow();
    if (known.current && who) kept.keep(who, list);
  }, [list]);

  // With the last one gone, why it didn't open still shows, and what the dialog of one says.
  if (list.length === 0 && asks.length === 0 && !error && !taking) return null;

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
        {asks.map((a) => {
          const title = a.title ?? "A file";
          return (
            <li key={a.id} className="flex items-center gap-x-3 gap-y-1 py-1 rounded-sm hover:bg-subtle flex-wrap [-webkit-touch-callout:none] select-none" data-hand-over={a.file}>
              <span className="cursor-default focus-visible:[box-shadow:0_0_0_2px_var(--muted)]">
                <span className="min-w-0 grid">
                  <span className="overflow-hidden text-ellipsis whitespace-nowrap text-ui font-normal">{a.title ? <Name>{title}</Name> : title}</span>
                  <span className="overflow-hidden text-ellipsis whitespace-nowrap text-caption text-muted-foreground">
                    {a.left
                      ? `Yours now: its owner ${a.left === "passed" ? "passed it on" : "closed their account"}`
                      : a.due !== undefined
                        ? `Yours on ${shortDayTime(a.due)}, from ${a.byHandle ? `@${a.byHandle}` : "its owner"}`
                        : `${a.byHandle ? `@${a.byHandle}` : "Someone"} wants to hand this file over to you`}
                  </span>
                </span>
              </span>
              <span className="home-invited-actions flex items-center gap-1.5 pr-2">
                <button type="button" aria-haspopup="dialog" onClick={() => setTaking(a)} aria-label={`Look at ${title}`}>
                  Look…
                </button>
              </span>
            </li>
          );
        })}
        {list.map((i, at) => {
          const key = keyOf(i);
          const title = i.title ?? "A file";
          return (
            // A row's error wraps under it.
            <li key={key} className="flex items-center gap-x-3 gap-y-1 py-1 rounded-sm hover:bg-subtle flex-wrap [-webkit-touch-callout:none] select-none" data-invite={key}>
              <span className="cursor-default focus-visible:[box-shadow:0_0_0_2px_var(--muted)] [&_.icon-tile]:rounded-[24%] [&_.icon-tile.monogram]:text-body">
                <span className="min-w-0 grid">
                  <span className="overflow-hidden text-ellipsis whitespace-nowrap text-ui font-normal">{i.title ? <Name>{title}</Name> : title}</span>
                  <span className="overflow-hidden text-ellipsis whitespace-nowrap text-caption text-muted-foreground">
                    {i.byHandle ? `@${i.byHandle}` : "Someone"} invited you as {AS[i.role]}
                  </span>
                </span>
              </span>
              <span className="home-invited-actions flex items-center gap-1.5 pr-2">
                {/* A new one where the row moves: a second press may be meant for the one that was there. */}
                <Accept key={`${i.at} ${asks.length + at}`} title={title} busy={busy[key]} onAccept={() => void answer(i, true)} />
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
      {taking?.left && (
        <LeftDialog
          ask={taking}
          onClose={() => setTaking(undefined)}
          onAnswered={() => {
            answeredAsk(taking);
            dropLiveWorkersCache(taking.app);
          }}
        />
      )}
      {taking && !taking.left && (
        <TakeOverDialog
          ask={taking}
          onClose={() => setTaking(undefined)}
          onDeclined={() => answeredAsk(taking)}
          onTaken={(due) => {
            // Theirs a day later: until then the row says when, and they can still stop it.
            if (due !== undefined) return acceptedAsk(taking, due);
            answeredAsk(taking);
            dropLiveWorkersCache(taking.app);
          }}
        />
      )}
      {error && !list.some((i) => keyOf(i) === error.key) && (
        <p className={invitedError} role="alert">
          {error.message}
        </p>
      )}
    </section>
  );
}
