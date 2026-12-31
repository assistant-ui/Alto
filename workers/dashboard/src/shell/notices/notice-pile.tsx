import { Notification01Icon } from "@hugeicons/core-free-icons";
import { Skeleton, Suggestions, type Suggestion } from "alto-ui/kit";
import { Icon as KitIcon } from "alto-ui/kit/icons";
import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router";
import { dropLiveWorkersCache } from "../../runtime/live-workers/cache";
import { answerInvite } from "../../files/sharing/invitations";
import { dismissNotice, loadNotices, type Note } from "./use-notices";
import { failed } from "../panels/say";
import { stillHere } from "../tabs/navigation/still-here";
import { shownName } from "../../../../../packages/protocol/src/shown-name";
import { waited } from "../../platform/browser/stale-chunks";
import { requestPermission } from "../../runtime/permissions/permissions";
import type { useUpdate } from "../../apps/updates/update";
import { AppIcon } from "../../components/app-icon";
import { Button, IconButton } from "../../components/button";
import { Icon } from "../../components/icon";
import { useArmed } from "../../components/use-armed";

/** Its buttons plain, as an app has them, an outlined one's line seen on a card in the dark too, and an app's picture as big as the pile's icon. */
const inShell =
  "[--border:color-mix(in_oklab,var(--kit-ink)_14%,transparent)] [&_:is(.suggest-open,.suggest-go,.suggest-close)]:border-0 [&_:is(.suggest-open,.suggest-go,.suggest-close)]:outline-none [&_:is(.suggest-open,.suggest-close)]:h-auto [&_.suggest-close]:h-5 [&_.suggest-close]:p-0 [&_.suggest-go]:p-0 [&_.suggest-open]:text-ink [&_:is(.suggest-open,.suggest-go):not(:hover,:focus-visible)]:bg-transparent [&_.suggest-open]:whitespace-normal [&_.icon-tile]:size-7 [&_.icon-tile]:rounded-sm";

/** Loose over any page: each card with a floating thing's shadow, and which one it is on a pill of its own. */
const loose =
  "[--shadow-card:var(--kit-shadow-menu)] [&_.suggest-dots]:w-max [&_.suggest-dots]:mx-auto [&_.suggest-dots]:mt-2 [&_.suggest-dots]:py-1.5! [&_.suggest-dots]:px-2.5 [&_.suggest-dots]:rounded-full [&_.suggest-dots]:bg-kit-surface [&_.suggest-dots]:[box-shadow:var(--kit-shadow-pill)]";

/** An invite's answers. An accepted one gives access: its yes waits until it was seen, as Home's does. */
function Answers({ busy, answer }: { busy: boolean; answer: (accept: boolean) => void }) {
  const armed = useArmed();
  return (
    <>
      <Button disabled={!armed || busy} onClick={() => answer(true)}>Accept</Button>
      <Button outlined disabled={busy} onClick={() => answer(false)}>Decline</Button>
    </>
  );
}

type Update = ReturnType<typeof useUpdate>;

/**
 * The notifications as the kit's items, what opens one and what puts it away: the same in the corner and in Settings. An
 * app's words are under its name and picture; Alto's own say what they are of. What somebody typed is in a box, so none
 * of it can pass for Alto's. A new version of Alto is first, and stays until it is loaded. `close`: puts away what shows
 * them, as one takes the person elsewhere.
 */
function useItems(notes: Note[] | undefined, update: Update, close: () => void) {
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const [updating, setUpdating] = useState(false);
  const go = (path: string) => {
    close();
    void navigate(path);
  };
  const answer = async (n: Note, invite: { app: string; id: string }, accept: boolean) => {
    setBusy(true);
    const still = stillHere();
    try {
      await answerInvite(invite, accept);
      if (!accept) return;
      dropLiveWorkersCache(invite.app);
      // Not over a person who went elsewhere meanwhile.
      if (still()) go(`/a/${encodeURIComponent(n.app)}/${encodeURIComponent(invite.id)}`);
    } catch (e) {
      failed(e);
      void loadNotices();
    } finally {
      setBusy(false);
    }
  };

  const items = (notes ?? []).map((n): Suggestion => {
    const { invite } = n;
    // Alto's own words name the app they are of; an app's say they are from it.
    const app = n.from && shownName(n.from.name, n.app);
    const name = n.own || n.held ? app : `From ${app ?? "an app that isn’t on this device"}`;
    return {
      id: n.id,
      ...(n.from ? { media: <AppIcon name={n.from.name} icon={n.from.icon} appKey={n.app} /> } : { icon: Notification01Icon }),
      title: n.title,
      about: [name, invite ? undefined : n.body].filter(Boolean).join(" · "),
      still: !n.path || !!invite,
      more: (n.said || n.unseen || n.ask || invite) && (
        <div className="grid gap-3">
          {n.said && (
            <dl className="m-0 grid grid-cols-[auto_1fr] items-baseline gap-x-3 gap-y-1.5 text-caption leading-caption text-kit-ink-2">
              {n.said.map(({ label, text }) => (
                <div key={label} className="contents">
                  <dt>{label}</dt>
                  <dd className="m-0 py-0.5 px-2 rounded-sm bg-[color-mix(in_oklab,var(--kit-ink)_7%,transparent)] wrap-anywhere">{text}</dd>
                </div>
              ))}
            </dl>
          )}
          <div className="flex flex-wrap gap-2">
            {invite ? (
              <Answers busy={busy} answer={(accept) => void answer(n, invite, accept)} />
            ) : (
              <>
                {n.ask && <Button onClick={() => (close(), void waited(requestPermission(n.ask!, "notifications")).then(loadNotices))}>Allow notifications…</Button>}
                {n.unseen && <Button outlined onClick={() => dismissNotice(n)}>Got it</Button>}
              </>
            )}
          </div>
        </div>
      ),
    };
  });
  if (update)
    items.unshift({
      id: "update",
      media: <Icon name="refresh" size={28} />,
      title: "Update available",
      about: update.desktop ? "Running agents go on." : "A new version of Alto is ready.",
      still: true,
      stays: true,
      more: (
        <Button disabled={updating} onClick={() => (setUpdating(true), void Promise.resolve(update.run()).catch(() => {}).then(() => update.desktop && setUpdating(false)))}>
          {updating ? "Updating…" : update.label}
        </Button>
      ),
    });
  const noteOf = (id: string) => notes!.find((n) => n.id === id)!;
  return { items, open: (id: string) => go(noteOf(id).path!), dismiss: (id: string) => dismissNotice(noteOf(id)) };
}

const NONE = "No notifications.";

/** The notifications under the bell, one on top of the rest (the kit's Suggestions): a press on one brings up the next, its arrow opens what it is about, and it is answered where it has a question, or put away for good. The last one put away, the corner is empty again. */
export function NoticePile({ notes, update, close }: { notes?: Note[]; update: Update; close: () => void }) {
  const { items, open, dismiss } = useItems(notes, update, close);
  const pile = useRef<HTMLDivElement>(null);
  const had = useRef(false);
  const some = items.length > 0;
  // The keyboard goes on from the button to them.
  useEffect(() => {
    if (some) pile.current?.querySelector<HTMLElement>("[data-first] > .suggest-open")?.focus({ preventScroll: true });
    else if (had.current) close();
    had.current = some;
  }, [some]);
  if (!notes && !some) return <Skeleton height={76} radius={20} />;
  if (!some)
    return (
      <p className="m-0 py-4 px-4 rounded-[20px] bg-kit-surface [box-shadow:var(--kit-shadow-menu)] text-ui leading-ui text-kit-ink-2" role="status">
        {NONE}
      </p>
    );
  return (
    <div ref={pile} className={`${inShell} ${loose}`}>
      <Suggestions whole label="Notifications" items={items} onOpen={open} onDismiss={dismiss} />
    </div>
  );
}

/** The same notifications in Settings, all of them under each other. */
export function NoticeList({ notes, update, close }: { notes?: Note[]; update: Update; close: () => void }) {
  const { items, open, dismiss } = useItems(notes, update, close);
  if (!notes && !items.length) return <Skeleton height={64} radius={12} />;
  if (!items.length) return <p className="m-0 text-ui leading-ui text-muted-foreground">{NONE}</p>;
  return (
    <ul className="m-0 p-0 list-none" aria-label="Notifications">
      {items.map(({ id, icon, media, title, about, more, still, stays }, at) => (
        <li key={id} className="grid grid-cols-[28px_minmax(0,1fr)_auto] gap-x-3 py-3 border-t border-t-(color:--dialog-line) [--border:var(--dialog-line)] text-ui leading-ui [&_.icon-tile]:size-7 [&_.icon-tile]:rounded-sm">
          {media ?? (icon && <KitIcon name={icon} size={28} />)}
          <div className="min-w-0 wrap-anywhere">
            <p className="m-0 font-medium">{title}</p>
            {about && <p className="m-0 text-muted-foreground">{about}</p>}
            {/* New where its row moves, as in the pile: a yes that waits until it was seen counts from there. */}
            {more && <div key={at} className="mt-2.5">{more}</div>}
          </div>
          <span className="flex items-start -mt-1">
            {!still && <IconButton size="sm" icon="arrow-right-02" label={`Open: ${title}`} tip="Open" onClick={() => open(id)} />}
            {!stays && <IconButton size="sm" icon="cancel-01" label={`Dismiss: ${title}`} tip="Dismiss" onClick={() => dismiss(id)} />}
          </span>
        </li>
      ))}
    </ul>
  );
}
