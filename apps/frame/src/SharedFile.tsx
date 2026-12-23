// A cloud file's page: the design is the file's LiveWorker's (backend/src/host.ts), live for everyone on the file over
// Statewire, and only the viewport stays on this device. The editor is the local one with the sync hooked in (sync.ts):
// its batches go out as `apply` commands, and the shared nodes, with its own unanswered batches on top, come back
// through editor.receive. Where this person points and what they selected go out as `presence`.
import { alto, type LiveWorker } from "@alto-os/sdk";
import { cloudTransport } from "@alto-os/sdk/statewire";
import { Offline, Waiting } from "alto-ui/live";
import { createContext, useContext, useEffect, useMemo, useRef, useState } from "react";
import { useStatewire } from "statewire";
import type { Commands, Presence, State } from "../backend/src/host";
import { Opening, typing, Workspace, type Kept } from "./App";
import { Peers } from "./canvas/Peers";
import { emptyDoc, parseViewport, type Op, type Vec, type Viewport } from "./model";
import { Editor, useEditor, useEditorState, VIEW_ONLY } from "./state/editor";
import type { Storage } from "./storage";
import { moveDesign } from "./move";
import { HEARTBEAT_MS, newest, optimistic, peers, PRESENCE_MS, STALE_MS, track, type Seen } from "./sync";

/** A cloud file keeps only its viewport on this device: its nodes are the LiveWorker's. */
const keepViewport: Kept = ({ viewport: { x, y, zoom } }) => ({ x, y, zoom });

/** The viewport this device last had on the file: undefined while it loads, null when there is none. */
function useSavedViewport(storage: Storage): Viewport | null | undefined {
  const [viewport, setViewport] = useState<Viewport | null>();
  useEffect(() => {
    storage.load().then(
      (json) => setViewport((json !== undefined && parseViewport(json)) || null),
      (error: unknown) => {
        console.error("[frame] couldn't read the saved viewport:", error);
        setViewport(null);
      },
    );
  }, [storage]);
  return viewport;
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

type Connection = ReturnType<typeof useStatewire<State | undefined, Commands>>["connection"];

/** The file's connection, read by the notice only, like PresenceContext. */
const ConnectionContext = createContext<Connection | undefined>(undefined);

const pill = "flex items-center gap-2 rounded-md border border-line bg-panel px-3 py-1.5 text-[12px] shadow-sm";

/**
 * The notices over the top of the canvas: the connection while it is down (a writer's changes then wait in this tab),
 * and the editor's: a viewer's standing line, or why a change wasn't kept.
 */
function Notice() {
  const editor = useEditor();
  const connection = useContext(ConnectionContext);
  const notice = useEditorState((s) => s.notice);
  const readOnly = useEditorState((s) => s.readOnly);
  if (!notice && !connection?.degraded) return null;
  return (
    <div data-canvas-ignore className="absolute left-1/2 top-3 flex max-w-[90%] -translate-x-1/2 flex-col items-center gap-1.5">
      {connection && <Offline connection={connection} unsaved={!readOnly} className={pill} />}
      {notice && (
        <div role="status" className={pill}>
          <span>{notice}</span>
          {!readOnly && (
            <button type="button" onClick={() => editor.set({ notice: null })} className="text-dim hover:text-fg" aria-label="Dismiss">
              ×
            </button>
          )}
        </div>
      )}
    </div>
  );
}

/** A design this device kept for the file before it moved to a host (move.ts), and how to delete it here once moved. */
export type MoveIn = { json: string; done: () => Promise<unknown> };

export function SharedFile({ worker, viewport, moveIn }: { worker: LiveWorker; viewport: Storage; moveIn?: MoveIn }) {
  const [transport] = useState(() => cloudTransport<State, Commands>(worker));
  const { state, commands, connection } = useStatewire<State | undefined, Commands>({ transport, optimistic });
  const saved = useSavedViewport(viewport);

  // This device's design goes into the file (what of it the file lacks, after a move cut short); the copy here goes
  // once all of it is in.
  const moving = useRef(false);
  const loaded = state !== undefined;
  useEffect(() => {
    if (!moveIn || !loaded || moving.current) return;
    moving.current = true;
    void moveDesign(moveIn.json, state.nodes, (ops) => commands.apply(ops)).then(
      async (view) => {
        if (!view) return;
        await viewport.save(JSON.stringify({ x: view.x, y: view.y, zoom: view.zoom }));
        await moveIn.done();
      },
      (error: unknown) => console.error("[frame] couldn't move this device's design into the file; it stays here:", error),
    );
    // Once, with the state as it first came.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [moveIn, loaded]);
  const [editor, setEditor] = useState<Editor>();
  const [me, setMe] = useState<string>();
  const [writer, setWriter] = useState<boolean>();

  // A viewer's editor makes no changes and says why (the file would refuse them all).
  useEffect(() => {
    if (editor && writer !== undefined) editor.set({ readOnly: !writer, notice: writer ? null : VIEW_ONLY });
  }, [editor, writer]);

  // Changes on their way to the file: only this page has them.
  const unsent = useRef(0);
  useEffect(() => alto.onRestart(() => (unsent.current ? false : typing() ? undefined : true)), []);
  const isReady = state !== undefined && saved !== undefined;
  useEffect(() => {
    if (!isReady || editor) return;
    const send = (ops: readonly Op[]) => {
      unsent.current++;
      void commands
        .apply([...ops])
        .catch((error: unknown) => {
          console.error("[frame] the file refused a change:", error);
          made.refused(error instanceof Error ? error.message : String(error));
        })
        .finally(() => unsent.current--);
    };
    const made = new Editor({ ...emptyDoc(), nodes: state.nodes, viewport: saved ?? emptyDoc().viewport }, send);
    setEditor(made);
  }, [isReady, editor, state, saved, commands]);

  useEffect(() => {
    if (state) editor?.receive(state.nodes);
  }, [editor, state]);

  // Presence: the newest cursor and selection, and a beat every HEARTBEAT_MS so the others keep showing this person. A
  // beat with nothing changed since the last send says only that: this person's other window, where they last did
  // something, keeps its cursor and selection for the others.
  const mine = useRef<{ cursor: Vec | null; selection: string[] }>({ cursor: null, selection: [] });
  const tell = useMemo(() => {
    let changed = true;
    const send = newest(
      (p: { cursor: Vec | null; selection: string[] }) => {
        const beat = !changed;
        changed = false;
        return commands.presence({ ...p, beat }).then(
          ({ user, writer }) => {
            setMe(user);
            setWriter(writer);
          },
          (error: unknown) => console.error("[frame] presence failed:", error),
        );
      },
      PRESENCE_MS,
    );
    return (beat?: "beat") => {
      if (!beat) changed = true;
      send({ ...mine.current });
    };
  }, [commands]);
  useEffect(() => {
    if (!editor) return;
    mine.current.selection = editor.getState().selection;
    tell();
    const unsubscribe = editor.subscribe(() => {
      if (editor.getState().selection === mine.current.selection) return;
      mine.current.selection = editor.getState().selection;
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
    const layer = (
      <>
        <PresenceLayer worker={worker} onCursor={onCursor} />
        <Notice />
      </>
    );
    return <Workspace editor={editor} storage={viewport} kept={keepViewport} layer={layer} />;
  }, [editor, viewport, worker, tell]);
  const presence = useMemo(() => ({ presence: state?.presence ?? {}, me }), [state?.presence, me]);
  if (!workspace) {
    return (
      <Opening>
        <Waiting connection={connection} worker={worker} loading="Opening the design…" failed="The design didn't open." />
      </Opening>
    );
  }
  return (
    <ConnectionContext.Provider value={connection}>
      <PresenceContext.Provider value={presence}>{workspace}</PresenceContext.Provider>
    </ConnectionContext.Provider>
  );
}
