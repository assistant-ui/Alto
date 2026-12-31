// One stream as the page shows it, a channel in the middle or a thread beside it: its messages in a column that scrolls
// under the bar, oldest at the top, and the composer at its foot. The newest messages are the stream's document (the
// host's Stream, which view follows); older ones come from history as the person scrolls up, and stay until a break, such
// as a reconnect (history.ts). What the person sends shows at once and is marked "Not sent. Retry" if it fails; its words are never lost.
import { type LiveWorker } from "@alto-os/sdk";
import { Fold, ShimmerText } from "alto-ui/kit";
import { useFoot } from "alto-ui/use-foot";
import { Fragment, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { happened, type Agent, type Member, type Message, type State, type Thread } from "../shared/community";
import { answering } from "./agents";
import { Composer, type Pending, type Place } from "./composer";
import { MessageFiles, UploadTray, type Upload } from "./files";
import { useStream, type Documents } from "./history";
import type { Send } from "./main";
import { type Mentionable } from "./mentions";
import { MessageRow, PendingRow, when } from "./message-row";
import { version } from "./saw";
import { draftOf, replyOf, unsent, type Answered, type Words } from "./unsent";

/** Whether the welcome's words came in already on this page: they do once. */
let revealed = false;

/** Messages by one author within this long of the one before show under one name. */
const RUN_MS = 5 * 60_000;
const CLOSED = "You can't post here any more.";

export function StreamView({ place, start, documents, send, touched, read, me, members, agents, working, canWrite, canPost, cannotPost, isAdmin, pinned, goTo, firstRun, pending, threads, unreadThread, worker, problem, returned, mentionable, uploads, dropping, onAttach, onRetryUpload, onRemoveUpload, onSend, onRetry, onEdit, onLost, onDelete, onCopy, onReact, onPin, onThread, onSeen, onArrived, onInvite }: {
  place: Place;
  /** What the top of its history says. */
  start?: ReactNode;
  /** Where its messages come from (history.ts). */
  documents?: Documents;
  send: Send;
  touched: State["touched"];
  /** The person's read marker as the stream opened (the view is the stream's own, made anew for each). */
  read: number;
  me?: string;
  members: Member[];
  agents: Agent[];
  /** The person's own agents that are at work now, wherever. */
  working: Agent[];
  /** Whether the person is more than a guest: they react. */
  canWrite: boolean;
  /** Whether the person may write here; if not, why (shown where the composer would be), or nothing for a guest. */
  canPost: boolean;
  cannotPost?: string;
  isAdmin: boolean;
  pinned: Set<string>;
  /** A message to show, picked elsewhere (the pinned list); a new object shows it again. */
  goTo?: { id: string };
  /** The community is new and the person is its owner: Invite people beside the welcome. */
  firstRun: boolean;
  pending: Pending[];
  /** A channel's threads, by the message each started from; none in a thread. */
  threads?: Map<string, Thread>;
  unreadThread?: (t: Thread) => boolean;
  worker: LiveWorker;
  problem: (e: unknown) => void;
  /** Changes when a message is put back in the composer (putBack). */
  returned: number;
  /** Who the person can mention. */
  mentionable: Mentionable[];
  /** The files the next message here takes. */
  uploads: Upload[];
  /** Files are being dragged over the page, and would go on the next message here. */
  dropping: boolean;
  onAttach: (files: File[]) => void;
  onRetryUpload: (u: Upload) => void;
  onRemoveUpload: (u: Upload) => void;
  onSend: (text: string, replyTo?: Answered) => void;
  onRetry: (p: Pending) => void;
  /** `at`: State's count as its words were taken into the box. */
  onEdit: (m: Message, text: string, at?: number) => Promise<boolean>;
  /** What the person was writing has no place any more: what happened, and their words. */
  onLost: (what: string, text: string) => void;
  onDelete: (m: Message) => void;
  onCopy: (text: string) => void;
  onReact: (m: Message, emoji: string, on: boolean) => Promise<unknown>;
  onPin?: (m: Message, on: boolean) => void;
  /** Opens the thread from this message, or starts it. */
  onThread?: (m: Message) => void;
  onSeen: (m: Message) => void;
  /** The file has these waiting messages now. */
  onArrived: (ids: string[]) => void;
  onInvite: () => void;
}) {
  const [replying, setReplying] = useState(() => replyOf(place.id));
  // Read back with the draft it is of, before the composer keeps what it shows.
  const [readAt, setReadAt] = useState(returned);
  if (readAt !== returned) {
    setReadAt(returned);
    setReplying((now) => replyOf(place.id) ?? now);
  }
  /** What was being typed over a message as this stream was left. */
  const [left] = useState(() => unsent.typing(place.id));
  const [editing, setEditing] = useState<{ id: string; at?: number } | undefined>(left?.over && { id: left.over.message.id, at: left.over.at });
  /** What is typed over that message now: an object of its own each time one is opened. */
  const typed = useRef<Words>(left ?? {});
  const { stream, older, readOlder, broke, held, gone } = useStream(place.id, documents, send, touched, problem, editing?.id, left?.over?.message);
  const [flash, setFlash] = useState<string>();
  const scroller = useRef<HTMLDivElement>(null);
  /** Where the person had read to as the stream opened, or the newest message shown before the last break: the "New" line stays above the first message after it. */
  const [readFrom, setReadFrom] = useState(read);
  const byId = new Map(members.map((m) => [m.id, m]));
  const nameOf = (id: string) => byId.get(id)?.name ?? agents.find((a) => a.id === id)?.name ?? (id === me ? "You" : "Someone");

  // The document's messages, after the older ones history brought that it no longer holds: a run with none missing.
  const doc = stream?.messages ?? [];
  const from = doc[0]?.n ?? Number.MAX_SAFE_INTEGER;
  const more = older ? older.more : (stream?.more ?? false);
  // A thread's first is the message it started from.
  const messages = [...(!more && stream?.root ? [stream.root] : []), ...(older?.messages ?? []).filter((m) => m.n < from), ...doc];
  // The one being changed, when those around it have gone from the run: it is no part of it, only drawn over it.
  const apart = editing && held?.id === editing.id && !messages.some((m) => m.id === held.id) ? held : undefined;
  const shown = new Set(messages.map((m) => m.id));
  const waiting = pending.filter((p) => !shown.has(p.id));
  const newest = messages.at(-1);
  useEffect(() => {
    if (waiting.length < pending.length) onArrived(pending.filter((p) => shown.has(p.id)).map((p) => p.id));
  }, [stream]);

  const stopEditing = () => {
    setEditing(undefined);
    unsent.type(place.id);
    typed.current = {};
  };
  /**
   * The person is done with it: with the focus in the edit field still, or on what holds it (Safari gives a pressed button none),
   * they type on in the composer. Not in one with something to send, which a second Enter would, nor with a finger, as the keyboard would come up.
   */
  const doneEditing = (id: string) => {
    const [row, at] = [rowOf(id), document.activeElement];
    const edit = row?.querySelector(".edit");
    const box = row?.closest(".stream")!.querySelector<HTMLTextAreaElement>(".composer textarea");
    if (box && !box.value && !box.form!.querySelector(".uploads") && matchMedia("(pointer: fine)").matches && edit && (edit.contains(at) || at?.contains(edit))) box.focus({ preventScroll: true });
    stopEditing();
  };
  // The message being changed was deleted: what was typed over it stays.
  useEffect(() => {
    if (!editing || !gone) return;
    if (typed.current.text?.trim()) onLost("That message was deleted.", (typed.current.told = typed.current.text));
    stopEditing();
  }, [gone]);

  /** How far the page itself scrolled the list last, to tell the person's scrolling from it. */
  const put = useRef(0);
  /** Every scroll of the page's own goes through here. Not one that is animated (jump), which the next jump stops. */
  const scrollTo = (box: HTMLElement, to: number) => {
    box.scrollTop = to;
    put.current = box.scrollTop;
    foot.moved();
  };
  // The newest message in view as it comes, while the person is at the foot; the channel opens at its foot.
  const foot = useFoot(scroller, 48, { onKept: () => (put.current = scroller.current!.scrollTop) });

  // Read up to the newest while the page is in view.
  useEffect(() => {
    if (!newest || newest.n <= 0) return;
    const look = () => document.visibilityState === "visible" && onSeen(newest);
    look();
    document.addEventListener("visibilitychange", look);
    return () => document.removeEventListener("visibilitychange", look);
  }, [newest?.id]);

  const rowOf = (id: string) => scroller.current?.querySelector<HTMLElement>(`[data-id="${CSS.escape(id)}"]`);
  /** The row whose words the person is changing, while it is in view: that is where they are then. */
  const writingAt = () => {
    const row = editing && rowOf(editing.id);
    if (!scroller.current || !row) return undefined;
    const [box, at] = [scroller.current.getBoundingClientRect(), row.getBoundingClientRect()];
    return at.bottom > box.top && at.top < box.bottom ? row : undefined;
  };
  /** Set as they were taken back to that row (below), over messages that aren't its neighbours: nothing is read for that. How far the list was scrolled for it, till they scroll. */
  const [rests, setRests] = useState<number>();
  const resting = !!apart && rests !== undefined;
  useEffect(() => void (apart || setRests(undefined)), [!apart]);

  /** What the person is at: the row they are writing in, or the one in the middle, or right under it where that is between two, or has a menu over it. */
  const placeAt = () => {
    const box = scroller.current;
    // They left the channel, or closed the thread, while older ones were read.
    if (!box) return undefined;
    const { left, top, width, height } = box.getBoundingClientRect();
    const middle = top + height / 2;
    const row = "[data-id]:not([data-apart])";
    return writingAt() ?? document.elementFromPoint(left + width / 2, middle)?.closest<HTMLElement>(row) ?? [...box.querySelectorAll<HTMLElement>(row)].find((el) => el.getBoundingClientRect().bottom > middle);
  };
  /** Whether they are at the foot, where new messages come. */
  const footIn = (box: HTMLElement) => box.scrollHeight - box.scrollTop - box.clientHeight < 48;
  /** The last read of older messages, till it is drawn. */
  const reading = useRef<Promise<unknown>>(undefined);
  /** Reads older messages into the run. What the person is at as they are drawn stays where it is; they may have scrolled since it was asked. */
  async function readMore(): Promise<boolean> {
    let at: HTMLElement | undefined;
    let was = 0;
    const read = (reading.current = readOlder(() => {
      at = placeAt();
      was = at?.getBoundingClientRect().top ?? 0;
    }));
    const came = await read;
    const box = scroller.current;
    if (box) scrollTo(box, box.scrollTop + (at?.isConnected ? at.getBoundingClientRect().top - was : 0));
    return came;
  }

  // Older messages as the top of the run comes into view.
  const top = useRef<HTMLLIElement>(null);
  const loading = useRef(false);
  useEffect(() => {
    const el = top.current;
    if (!el || !more || resting) return;
    const seen = new IntersectionObserver(([entry]) => {
      if (!entry?.isIntersecting || loading.current || !search.current.over || !messages[0]) return;
      loading.current = true;
      void readMore().finally(() => {
        loading.current = false;
        note();
      });
    }, { root: scroller.current });
    seen.observe(el);
    return () => seen.disconnect();
  }, [more, messages[0]?.id, resting]);

  /** The message `find` picks from the run's rows, reading older ones until it is here; nothing if there is none, or they can't be read. `stop`: it isn't wanted any more. */
  async function reach(find: (rows: HTMLElement[]) => HTMLElement | undefined, stop?: () => boolean): Promise<HTMLElement | undefined> {
    for (;;) {
      // Looked at again after each read: the person may have gone to another channel, or closed the thread.
      if (!scroller.current || stop?.()) return undefined;
      const rows = [...scroller.current.querySelectorAll<HTMLElement>("[data-id]:not([data-apart])")];
      const row = find(rows);
      if (row || !(await readMore())) return row;
    }
  }
  // After a break (a reconnect), what came meanwhile is under the "New" line, and someone who had scrolled up is taken
  // back to the message they were at, or to the newest if it can't be read. To one they were changing without reading
  // anything: it is here, in the run or over it.
  /**
   * The search for their place, `over` once it was found, or they went somewhere themselves and are where they want to be:
   * by scrolling, more than a trackpad's last bit, by a press in the list, by sending, or by a jump to a message. Another
   * break ends it too, and may start the next.
   */
  const search = useRef({ over: true });
  const stayHere = () => {
    search.current.over = true;
    jumping.current = undefined;
  };
  /** The jump under way. A break doesn't end it, as it does the search: the message they asked for is still the one they want. */
  const jumping = useRef<object>(undefined);
  const spot = useRef<{ id: string; n: number; top: number; writing: boolean }>(undefined);
  // Before the list, shorter now, scrolls by itself.
  useLayoutEffect(() => {
    if (!broke) return;
    // Still looking: the list, shorter, may have put them at its foot by itself. That is not where they were.
    const looking = !search.current.over;
    search.current.over = true;
    setReadFrom(broke.after);
    if (!spot.current) return;
    const { id, n, top, writing } = spot.current;
    const box = scroller.current;
    if (!box) return;
    // The list, shorter, may have moved by itself: that is not the person's scrolling.
    put.current = box.scrollTop;
    const back = writing && id === editing?.id ? rowOf(id) : undefined;
    if (back) {
      scrollTo(box, box.scrollTop + back.getBoundingClientRect().top - top);
      foot.along = footIn(box);
      setRests(box.scrollTop);
      return;
    }
    if (foot.along && !looking) return;
    const mine: { over: boolean } = { over: false };
    search.current = mine;
    // The last one at or before it: that one, or the one before it if it was deleted.
    void reach((rows) => rows.filter((row) => Number(row.dataset.n) <= n).at(-1), () => mine.over).then((el) => {
      if (search.current !== mine) return;
      if (mine.over) return note();
      mine.over = true;
      scrollTo(box, el ? box.scrollTop + el.getBoundingClientRect().top - top : box.scrollHeight);
    });
  }, [broke]);
  /** Notes where the person is: not while their place is looked for, until they go somewhere themselves. */
  const note = () => {
    if (!search.current.over) return;
    const at = placeAt();
    if (at) spot.current = { id: at.dataset.id!, n: Number(at.dataset.n), top: at.getBoundingClientRect().top, writing: at === writingAt() };
  };
  // Also where nothing scrolled: they began to change one. Not as messages come: after a break the list is drawn once
  // with the new ones beside the old, before it is known for one.
  useLayoutEffect(note, [editing?.id]);

  /** Shows a message (one a reply answers, or a pinned one), reading older history until it is here. */
  async function jump(id: string) {
    // An earlier jump ends here, and its scroll stops. The scroll's last frame is still to come, and would count as the
    // person's; the press that asked for this one says stayHere too, once it is through.
    stayHere();
    if (scroller.current) scrollTo(scroller.current, scroller.current.scrollTop);
    await new Promise(requestAnimationFrame);
    stayHere();
    const mine = (jumping.current = {});
    if (scroller.current) put.current = scroller.current.scrollTop;
    let el: HTMLElement | undefined;
    do {
      el = await reach((rows) => rows.find((row) => row.dataset.id === id), () => jumping.current !== mine);
      // Drawn while the list scrolls there, what is still being read (for an earlier jump, or as they scrolled up) would stop it halfway.
      await reading.current;
      // What was here may have been dropped meanwhile (a break): then it is looked for again.
    } while (el && !el.isConnected);
    if (!el || jumping.current !== mine) return;
    jumping.current = undefined;
    // The connection may have broken again while it was read.
    search.current.over = true;
    foot.show(el);
    setFlash(id);
    setTimeout(() => setFlash((f) => (f === id ? undefined : f)), 1600);
  }

  useEffect(() => {
    if (goTo && stream) void jump(goTo.id);
  }, [goTo, !!stream]);

  const newAt = messages.find((m) => m.n > readFrom && m.author !== me && m.authorKind !== "system")?.id;

  const busy = new Intl.ListFormat("en").format(answering(working, place.slow.channel, messages).map((a) => a.name));
  // Kept while the line folds away.
  const said = useRef("");
  if (busy) said.current = `${busy} ${busy.includes(" and ") ? "are" : "is"} answering…`;
  /** The live agent a reply is to, by its name: it hears a reply that mentions it. */
  const replyAgent = replying?.authorKind === "agent" ? agents.find((a) => a.id === replying.author && a.endedAt === undefined)?.name : undefined;

  let previous: Message | undefined;
  return (
    <div className="stream" data-stream={place.id}>
      <div
        ref={scroller}
        className="stream-scroll"
        onScroll={(e) => {
          const box = e.currentTarget;
          foot.handlers.onScroll();
          if (Math.abs(box.scrollTop - put.current) > 50) stayHere();
          if (rests !== undefined && Math.abs(box.scrollTop - rests) > 2) setRests(undefined);
          note();
        }}
        // A press on anything here says that they are where they want to be: Reply, a menu, a word to copy. From the
        // keyboard it is a click alone.
        onPointerDown={stayHere}
        onClick={stayHere}
        onTouchStart={foot.handlers.onTouchStart}
        onKeyDown={foot.handlers.onKeyDown}
        // At the very top nothing scrolls, and they want what is over it all the same.
        onWheel={(e) => {
          foot.handlers.onWheel(e);
          setRests(undefined);
        }}
        onTouchMove={(e) => {
          foot.handlers.onTouchMove(e);
          setRests(undefined);
        }}
      >
        <div className="stream-column">
          {!more && stream && start}
          {stream && !messages.length && !waiting.length && !apart && <p className="quiet stream-empty">No messages yet. Say hello.</p>}
          <ol className="messages" aria-label={`Messages in ${place.label}`}>
            {(apart ? [apart, ...messages] : messages).map((m) => {
              const run = previous && previous !== apart && !m.replyTo && m.authorKind !== "system" && previous.authorKind === m.authorKind && previous.author === m.author && m.at - previous.at < RUN_MS && newAt !== m.id;
              previous = m;
              const author = byId.get(m.author);
              const thread = threads?.get(m.id);
              return (
                <Fragment key={m.id}>
                  {more && m === messages[0] && <li ref={top} className="stream-more" aria-hidden />}
                  {newAt === m.id && (
                    <li className="new-line" aria-label="New messages">
                      <span>New</span>
                    </li>
                  )}
                  {m.authorKind === "system" ? (
                    <li data-n={m.n} data-id={m.id} className="system-line">
                      <span>{`${nameOf(m.author)} ${happened(m.text)}.`}</span>
                      <time>{when(m.at)}</time>
                    </li>
                  ) : (
                    <MessageRow
                      m={m}
                      run={!!run}
                      apart={m === apart}
                      name={nameOf(m.author)}
                      image={author?.image}
                      me={me}
                      canWrite={canWrite}
                      canReply={canPost && m.id !== stream?.root?.id}
                      isAdmin={isAdmin}
                      nameOf={nameOf}
                      thread={thread}
                      threadUnread={!!thread && !!unreadThread?.(thread)}
                      onThread={onThread && (thread || canPost) ? () => onThread(m) : undefined}
                      pinned={pinned.has(m.id)}
                      flash={flash === m.id}
                      editing={editing?.id === m.id && !m.deleted}
                      typed={typed.current.text}
                      onTyped={(text) => ((typed.current.text = text), unsent.type(place.id, typed.current))}
                      reveal={firstRun && m.id === "welcome" && !revealed && (revealed = true)}
                      quoteName={m.reply ? nameOf(m.reply.author) : ""}
                      onReply={() => setReplying(m)}
                      onEdit={() => {
                        const { text, over, sent } = typed.current;
                        // One is changed at a time: what was typed over another is for the person to copy, what isn't in its save on the way.
                        if (text?.trim() && text !== over?.message.text && text !== sent) onLost("Your other edit was closed.", text);
                        typed.current = { over: { message: m, at: version() } };
                        unsent.type(place.id, typed.current);
                        setEditing({ id: m.id, at: version() });
                      }}
                      onEdited={async (text) => {
                        const [mine, was] = [typed.current, typed.current.text];
                        mine.sent = text;
                        const saved = await onEdit(m, text, editing?.at);
                        if (mine.sent === text) delete mine.sent;
                        // Its field closed since, or the stream was left: another one open by now stays as it is, and what was sent and refused has no other place.
                        if (!scroller.current || typed.current !== mine) {
                          if (mine.text === was) unsent.edited(place.id, mine);
                          return void (!saved && was?.trim() && mine.told !== text && onLost("That edit wasn't saved.", text));
                        }
                        // Changed somewhere else since: the next save is over what it says now.
                        if (!saved) (setEditing((e) => e && { ...e, at: version() }), mine.over && (mine.over.at = version()));
                        // What was typed since stays.
                        else if (mine.text === was) doneEditing(m.id);
                      }}
                      onCancelEdit={() => doneEditing(m.id)}
                      onDelete={() => onDelete(m)}
                      onCopy={() => onCopy(m.text)}
                      onReact={(emoji, on) => onReact(m, emoji, on)}
                      onPin={onPin && ((on) => onPin(m, on))}
                      onJump={(id) => void jump(id)}
                      files={m.files && <MessageFiles files={m.files} worker={worker} problem={problem} />}
                    >
                      {firstRun && m.id === "welcome" && (
                        <button type="button" className="solid-btn invite" onClick={onInvite}>
                          Invite people
                        </button>
                      )}
                    </MessageRow>
                  )}
                </Fragment>
              );
            })}
            {waiting.map((p) => (
              <PendingRow key={p.id} p={p} name={nameOf(me ?? "")} image={me ? byId.get(me)?.image : undefined} files={p.files && <MessageFiles files={p.files} worker={worker} problem={problem} />} onRetry={onRetry} />
            ))}
          </ol>
          <Fold open={!!busy}>
            <p className="answering" role="status">
              <ShimmerText>{said.current}</ShimmerText>
            </p>
          </Fold>
        </div>
      </div>
      {canPost || draftOf(place.id) ? (
        // Written before they couldn't post any more: still here to copy.
        <Composer key={place.id} place={place} closed={canPost ? undefined : (cannotPost ?? CLOSED)} returned={returned} mentionable={mentionable} replying={replying} replyName={replying ? nameOf(replying.author) : ""} replyAgent={replyAgent} onCancelReply={() => setReplying(undefined)} uploads={uploads} dropping={dropping} onAttach={onAttach} onRetryUpload={onRetryUpload} onRemoveUpload={onRemoveUpload} onSend={(text) => {
          foot.toFoot();
          stayHere();
          onSend(text, replying);
          setReplying(undefined);
        }} />
      ) : uploads.length ? (
        // Attached before they couldn't post any more: still here to take off.
        <div className="composer">
          <UploadTray uploads={uploads} onRetry={onRetryUpload} onRemove={onRemoveUpload} />
          <p className="composer-note">{cannotPost ?? CLOSED}</p>
        </div>
      ) : (
        cannotPost && <p className="composer-note">{cannotPost}</p>
      )}
    </div>
  );
}
