// Undo and Redo of what this person did to candidates: ⌘Z, and the Undo on the toast. Kept for this browser tab, by file,
// so a reload keeps it. A move goes back only where the candidate still is where it put them. What the agent was asked for
// can't be taken back: ⌘Z says so, and the next one goes past it.
import { errorText, refusedAs } from "alto-ui/error-text";
import { composing, shortcutKey } from "alto-ui/keys";
import { useEffect, useRef, useState } from "react";
import type { HiringStage } from "../shared/hiring";

const KEPT_MS = 10 * 60_000;
const MOST = 50;

type Move = { key: string; from: HiringStage; to: HiringStage };
type Entry = { label: string; at: number; move?: Move };
type History = { done: Entry[]; undone: Entry[] };
export type Say = (text: string, action?: { label: string; run: () => void }) => void;

function read(name: string): History {
  try {
    const kept = JSON.parse(sessionStorage.getItem(name) ?? "") as Partial<History>;
    const fresh = (entries: unknown) => (Array.isArray(entries) ? (entries as Entry[]).filter((e) => typeof e?.label === "string" && Date.now() - e.at < KEPT_MS) : []);
    return { done: fresh(kept.done), undone: fresh(kept.undone) };
  } catch {
    return { done: [], undone: [] };
  }
}
function keep(name: string, history: History) {
  try {
    sessionStorage.setItem(name, JSON.stringify(history));
  } catch {}
}

/** `move` puts a candidate somewhere, where they are at `from` still. */
export function useUndo(file: string, move: (m: Move) => Promise<unknown>, say: Say) {
  const name = `hiring:undo:${file}`;
  const latest = useRef({ move, say });
  latest.current = { move, say };
  const [undo] = useState(() => {
    // One at a time: quick presses walk back in order.
    let queue: Promise<unknown> = Promise.resolve();
    const step = (which: "undo" | "redo"): boolean => {
      const [out, into] = which === "undo" ? (["done", "undone"] as const) : (["undone", "done"] as const);
      const history = read(name);
      const entry = history[out].pop();
      if (!entry) return false;
      const { move: was } = entry;
      if (!was) {
        keep(name, history);
        latest.current.say("Sorry, this action can't be undone");
        return true;
      }
      const after = { ...entry, at: Date.now() };
      history[into].push(after);
      keep(name, history);
      queue = queue.then(async () => {
        try {
          await latest.current.move(which === "undo" ? { key: was.key, from: was.to, to: was.from } : was);
          const back = which === "undo" ? "redo" : "undo";
          latest.current.say(`${which === "undo" ? "Undid" : "Redid"}: ${entry.label}`, { label: back === "redo" ? "Redo" : "Undo", run: () => void step(back) });
        } catch (e) {
          // Refused for good, it goes. Cut off on the way, it is back where it was, to try again.
          const now = read(name);
          now[into] = now[into].filter((x) => x.at !== after.at || x.label !== after.label);
          if (!refusedAs(e)) now[out].push(entry);
          keep(name, now);
          latest.current.say(`Couldn't ${which}: ${errorText(e).replace(/\.$/, "")}.`);
        }
      });
      return true;
    };
    const push = (entry: Omit<Entry, "at">) => keep(name, { done: [...read(name).done, { ...entry, at: Date.now() }].slice(-MOST), undone: [] });
    return {
      step,
      /** A move that was made. */
      moved(label: string, was: Move) {
        push({ label, move: was });
        latest.current.say(label, { label: "Undo", run: () => void step("undo") });
      },
      /** Something that can't be taken back. */
      did: (label: string) => push({ label }),
    };
  });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || !(e.metaKey || e.ctrlKey) || e.altKey || composing(e)) return;
      // A field has its own, and an open menu keeps its keys.
      if ((e.target as Element | null)?.closest?.("input, textarea, [role=menu]")) return;
      const key = shortcutKey(e);
      const which = key === "z" ? (e.shiftKey ? "redo" : "undo") : key === "y" && e.ctrlKey && !e.shiftKey ? "redo" : undefined;
      if (which && undo.step(which)) e.preventDefault();
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, [undo]);
  return undo;
}
export type Undo = ReturnType<typeof useUndo>;
