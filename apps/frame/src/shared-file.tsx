// A file's page: the design is its LiveWorker's (backend/src/host.ts), live for everyone on the file over Statewire, and
// only the viewport stays on this device. The editor knows nothing of the wire, and the sync is hooked in (sync.ts): its
// batches go out as `apply` commands, and the shared nodes, with its own unanswered batches on top, come back
// through editor.receive. Where this person points and what they selected go out as the page's context.
import { alto, type LiveWorker } from "@alto-os/sdk";
import { errorText } from "alto-ui/error-text";
import { cloudTransport } from "@alto-os/sdk/statewire";
import { shownInside } from "alto-ui/here";
import { useCanWrite, Waiting } from "alto-ui/live";
import { useMoveIn, useMoveSend } from "alto-ui/move-in";
import { MoveNotes } from "alto-ui/move-notes";
import { onPageAway, Sending } from "alto-ui/on-page-away";
import { RefusedWords } from "alto-ui/unsaved";
import { useRefusedWords } from "alto-ui/use-refused-words";
import { createContext, useContext, useEffect, useMemo, useRef, useState } from "react";
import { useStatewire } from "statewire";
import type { Commands, Presence, State } from "../backend/src/host";
import { useKeepUnsent } from "../../shared/use-keep-unsent";
import { Opening, typing, Workspace } from "./app";
import { Peers } from "./canvas/peers";
import { emptyDoc } from "../shared/model/nodes";
import { parseViewport } from "../shared/model/serialize";
import type { Op, Vec, Viewport } from "../shared/model/types";
import { Editor, VIEW_ONLY } from "./state/editor";
import { MOVE_WORDS, moveOf } from "./move";
import { load, save } from "./storage";
import { HEARTBEAT_MS, newest, optimistic, peers, PRESENCE_MS, STALE_MS, track, type Seen } from "./sync";

/** Quiet time after the last move of the canvas before the viewport is saved. */
const SAVE_DEBOUNCE_MS = 500;

/** The viewport this device last had on the file: undefined while it loads, null when there is none. */
function useSavedViewport(key: string): Viewport | null | undefined {
  const [viewport, setViewport] = useState<Viewport | null>();
  useEffect(() => {
    load(key).then(
      (json) => setViewport((json !== undefined && parseViewport(json)) || null),
      (error: unknown) => {
        console.error("[frame] couldn't read the saved viewport:", error);
        setViewport(null);
      },
    );
  }, [key]);
  return viewport;
}

/** Keeps the editor's viewport on this device, a moment after each move and as the page goes. */
function useKeepViewport(editor: Editor | undefined, key: string) {
  useEffect(() => {
    if (!editor) return;
    let saved = editor.getState().viewport;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const flush = (leaving = false) => {
      clearTimeout(timer);
      const { viewport } = editor.getState();
      if (viewport === saved) return;
      save(key, JSON.stringify(viewport), leaving).then(
        () => (saved = viewport),
        (error: unknown) => console.error("[frame] couldn't save the viewport:", error),
      );
    };
    let seen = saved;
    const unsubscribe = editor.subscribe(() => {
      const { viewport } = editor.getState();
      if (viewport === seen) return;
      seen = viewport;
      clearTimeout(timer);
      timer = setTimeout(flush, SAVE_DEBOUNCE_MS);
    });
    const offAway = onPageAway(() => flush(), () => flush(true));
    return () => {
      flush();
      unsubscribe();
      offAway();
    };
  }, [editor, key]);
}

/** The people on the file in their Alto names, fetched again when someone new shows up. */
function useNames(worker: LiveWorker, users: readonly string[]): Readonly<Record<string, string>> {
  const [names, setNames] = useState<Record<string, string>>({});
  const unknown = users.filter((u) => !(u in names)).join(" ");
  useEffect(() => {
    if (!unknown) return;
    worker.profiles().then(
      (profiles) => setNames((was) => ({ ...was, ...Object.fromEntries(unknown.split(" ").map((u) => [u, profiles.find((p) => p.id === u)?.name ?? "Someone"])) })),
      (error: unknown) => console.error("[frame] couldn't read who is on the file:", error),
    );
  }, [worker, unknown]);
  return names;
}

/** The file's presence and this person's user id, read by the layer only, so a cursor moving redraws nothing else. */
const PresenceContext = createContext<{ presence: Readonly<Record<string, Presence>>; me: string | undefined }>({ presence: {}, me: undefined });

function PresenceLayer({ worker, onCursor }: { worker: LiveWorker; onCursor: (cursor: Vec | null) => void }) {
  const { presence, me } = useContext(PresenceContext);
  // Entries carry the server's clock, so this page times them by when it saw each one change.
  const [seen, setSeen] = useState<Seen>(new Map());
  const [now, setNow] = useState(Date.now);
  useEffect(() => setSeen((was) => track(was, presence, Date.now())), [presence]);
  useEffect(() => {
    const tick = setInterval(() => setNow(Date.now()), STALE_MS / 6);
    return () => clearInterval(tick);
  }, []);
  const shown = peers(presence, seen, me, now);
  const names = useNames(
    worker,
    shown.map((p) => p.user),
  );
  return <Peers peers={shown} names={names} onCursor={onCursor} />;
}

/** The words `ops` write, by layer. */
const writtenIn = (ops: readonly Op[]): Record<string, string> =>
  Object.fromEntries(ops.flatMap((op) => (op.type === "create" && op.node.type === "text" ? [[op.node.id, op.node.content]] : op.type === "set" && op.props.content !== undefined ? [[op.id, op.props.content]] : [])));

/** `id`: the live file's, for what this device keeps of it. `kept`: it has a design to move in (move.ts). */
export function SharedFile({ worker, id, kept }: { worker: LiveWorker; id: string; kept: boolean }) {
  const viewportKey = `${id}:viewport`;
  const unsent = useKeepUnsent<Commands>(worker, ({ method, params }, answer) => {
    if (method !== "apply") return undefined;
    const written = writtenIn(params[0]);
    if (!answer) return written;
    if (!("changed" in answer)) return undefined;
    const lost = [...(answer.gone ?? []), ...(answer.unsaved ?? [])].filter((id) => written[id]?.trim());
    return lost.length ? Object.fromEntries(lost.map((id) => [id, written[id]])) : !!answer.kept?.length || undefined;
  });
  const [transport] = useState(() => cloudTransport<State, Commands>(worker));
  const { state, getState, commands, invoke, outbox, connection, setContext } = useStatewire<State | undefined, Commands>({ transport, optimistic, ...unsent.keeps });
  const saved = useSavedViewport(viewportKey);

  const sendMove = useMoveSend({ invoke, outbox, connection });
  // This device's design goes into the file (move.ts); the copy here goes once all of it is in.
  const moved = useMoveIn(
    state !== undefined && kept,
    () => [moveOf(id, worker.id, () => getState()!.nodes, (ops) => sendMove("apply", ops), (viewport) => save(viewportKey, JSON.stringify(viewport)))],
    MOVE_WORDS,
  );
  const [editor, setEditor] = useState<Editor>();
  useKeepViewport(editor, viewportKey);
  const [me, setMe] = useState<string>();
  const [tab] = useState(() => crypto.randomUUID());
  // Nothing changes in a page that is only shown inside another.
  const writer = useCanWrite(worker) && !shownInside();

  // A viewer's editor makes no changes and says why (the file would refuse them all).
  useEffect(() => {
    if (editor) editor.set({ readOnly: !writer, notice: writer ? null : VIEW_ONLY, ...(!writer && { tool: "move", pen: null, preview: null, guides: [], dropTargetId: null }) });
  }, [editor, writer]);

  // Changes on their way to the file: only this page has them.
  const words = useRefusedWords();
  const [sending] = useState(() => new Sending());
  useEffect(() => alto.onRestart(async () => (!words.refused && (await sending.settled()) ? (typing() ? undefined : true) : false)), [words.refused]);
  const isReady = state !== undefined && saved !== undefined;
  useEffect(() => {
    if (!isReady || editor) return;
    const send = (ops: readonly Op[]) =>
      sending
        .add(commands.apply([...ops]))
        .then(({ changed, kept, gone = [], unsaved = [] }) => {
          if (kept?.length) made.set({ notice: "Someone changed or removed a layer since. Their changes stay." });
          if (unsaved.length) {
            const written = writtenIn(ops);
            made.unsaved(Object.fromEntries(unsaved.map((id) => [id, written[id] ?? ""])));
          }
          return { gone, unsaved, skipped: changed === 0 && !!kept?.length };
        })
        .catch((error: unknown) => {
          console.error("[frame] the file refused a change:", error);
          words.add(error, writtenIn(ops));
          made.refused(errorText(error));
          return undefined;
        });
    const made = new Editor({ ...emptyDoc(), nodes: state.nodes, viewport: saved ?? emptyDoc().viewport }, send, (text) =>
      words.add(new Error("Your words couldn't be saved in this layer."), text),
    );
    setEditor(made);
  }, [isReady, editor, state, saved, commands, getState]);

  useEffect(() => {
    // A commit after this render is already in the optimistic state.
    const latest = getState();
    if (latest) editor?.receive(latest.nodes);
  }, [editor, state, getState]);

  // Presence: the newest cursor and selection, and a beat every HEARTBEAT_MS so the others keep showing this person. A
  // beat with nothing changed since the last send says only that: this person's other window, where they last did
  // something, keeps its cursor and selection for the others.
  const mine = useRef<{ cursor: Vec | null; selection: string[] }>({ cursor: null, selection: [] });
  const tell = useMemo(() => {
    let moved = 0;
    let told = 0;
    const send = newest(
      async (p: { cursor: Vec | null; selection: string[] }) => {
        const beat = moved === told;
        told = moved;
        try {
          // A backend of an older build takes it as a command only.
          if (getState()?.here) setContext("default", { tab, ...p, moved });
          else setMe((await commands.presence({ ...p, beat })).user);
        } catch (error) {
          console.error("[frame] presence failed:", error);
        }
      },
      PRESENCE_MS,
    );
    return (beat?: "beat") => {
      // Only shown inside another page (a card in Library): nobody is at it.
      if (shownInside()) return;
      if (!beat) moved = Math.max(moved + 1, Date.now());
      send({ ...mine.current });
    };
  }, [commands, getState, setContext, tab]);
  const said = state?.here?.find((page) => page.id === tab)?.user;
  // Kept once known: a page that comes back may miss from the list, or find its name taken.
  useEffect(() => void (said && setMe((was) => was ?? said)), [said]);
  useEffect(() => {
    if (!editor || shownInside()) return;
    mine.current.selection = editor.getState().selection;
    tell();
    const unsubscribe = editor.subscribe(() => {
      // Picking the same layer again makes a new list without changing the selection.
      const { selection } = editor.getState();
      if (selection.join() === mine.current.selection.join()) return;
      mine.current.selection = selection;
      tell();
    });
    const heartbeat = setInterval(() => tell("beat"), HEARTBEAT_MS);
    return () => {
      unsubscribe();
      clearInterval(heartbeat);
    };
  }, [editor, tell]);

  // One element for the whole editor: new presence reaches PresenceLayer through the context and redraws only it.
  const workspace = useMemo(() => {
    if (!editor) return undefined;
    const onCursor = (cursor: Vec | null) => {
      mine.current.cursor = cursor;
      tell();
    };
    return <Workspace editor={editor} layer={<PresenceLayer worker={worker} onCursor={onCursor} />} />;
  }, [editor, worker, tell]);
  const presence = useMemo(() => ({ presence: state?.presence ?? {}, me: me ?? said }), [state?.presence, said, me]);
  if (!workspace) {
    return (
      <Opening>
        <Waiting connection={connection} worker={worker} loading="Opening the design…" failed="The design didn't open." />
      </Opening>
    );
  }
  return (
    <>
      <PresenceContext.Provider value={presence}>{workspace}</PresenceContext.Provider>
      <MoveNotes moved={moved} more={unsent} connection={connection} canEdit={writer} />
      <RefusedWords words={words} name="Frame text.txt" />
    </>
  );
}
