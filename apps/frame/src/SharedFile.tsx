// A cloud file's page: the design is the file's LiveWorker's (backend/src/host.ts), live for everyone on the file over
// Statewire, and only the viewport stays on this device. The editor is the local one with the sync hooked in (sync.ts):
// its batches go out as `apply` commands, and the shared nodes, with its own unanswered batches on top, come back
// through editor.receive. Where this person points and what they selected go out as `presence`.
import type { LiveWorker } from "@assistant-ui/appos";
import { cloudTransport } from "appos-statewire/client";
import { createContext, useContext, useEffect, useMemo, useRef, useState } from "react";
import { useStatewire } from "statewire";
import type { Commands, Presence, State } from "../backend/src/host";
import { Opening, Workspace, type Kept } from "./App";
import { Peers } from "./canvas/Peers";
import { emptyDoc, parseViewport, type Op, type Vec, type Viewport } from "./model";
import { Editor } from "./state/editor";
import type { Storage } from "./storage";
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

/** The people on the file in their appOS names, fetched again when someone new shows up. */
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

export function SharedFile({ worker, viewport }: { worker: LiveWorker; viewport: Storage }) {
  const [transport] = useState(() => cloudTransport<State, Commands>(worker));
  const { state, commands } = useStatewire<State | undefined, Commands>({ transport, optimistic });
  const saved = useSavedViewport(viewport);
  const [editor, setEditor] = useState<Editor>();
  const [me, setMe] = useState<string>();

  const isReady = state !== undefined && saved !== undefined;
  useEffect(() => {
    if (!isReady || editor) return;
    const send = (ops: readonly Op[]) => void commands.apply([...ops]).catch((error: unknown) => console.error("[frame] the file refused a change:", error));
    setEditor(new Editor({ ...emptyDoc(), nodes: state.nodes, viewport: saved ?? emptyDoc().viewport }, send));
  }, [isReady, editor, state, saved, commands]);

  useEffect(() => {
    if (state) editor?.receive(state.nodes);
  }, [editor, state]);

  // Presence: the newest cursor and selection, and again every HEARTBEAT_MS so the others keep showing this person.
  const mine = useRef<{ cursor: Vec | null; selection: string[] }>({ cursor: null, selection: [] });
  const tell = useMemo(() => {
    const send = newest(
      (p: { cursor: Vec | null; selection: string[] }) =>
        commands.presence(p).then(
          ({ user }) => setMe(user),
          (error: unknown) => console.error("[frame] presence failed:", error),
        ),
      PRESENCE_MS,
    );
    return () => send({ ...mine.current });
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
    const heartbeat = setInterval(tell, HEARTBEAT_MS);
    return () => {
      unsubscribe();
      clearInterval(heartbeat);
    };
  }, [editor, tell]);

  // One element for the whole editor: new presence reaches PresenceLayer through the context and redraws only it.
  const workspace = useMemo(() => {
    if (!editor) return <Opening />;
    const onCursor = (cursor: Vec | null) => {
      mine.current.cursor = cursor;
      tell();
    };
    return <Workspace editor={editor} storage={viewport} kept={keepViewport} layer={<PresenceLayer worker={worker} onCursor={onCursor} />} />;
  }, [editor, viewport, worker, tell]);
  const presence = useMemo(() => ({ presence: state?.presence ?? {}, me }), [state?.presence, me]);
  return <PresenceContext.Provider value={presence}>{workspace}</PresenceContext.Provider>;
}
