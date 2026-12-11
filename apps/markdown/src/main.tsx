// Markdown on appOS: each file is one document. View renders it; Edit is
// a plain text box that saves as you type. The first H1 names the file on
// Home and in Recent. New makes another file; Import and drop fill an empty
// document, or open the text as a new one. Copy link moves the document to
// the appOS cloud as a live file (no account; the link is the key) and copies
// its short link: anyone who opens it sees the document and edits it live.
// Drawn with appos-ui, as nomOS and the Board are.
import "./styles.css";
import { appos, type LiveText } from "@assistant-ui/appos";
import { Button } from "appos-ui";
import { useSyncExternalStore } from "react";
import { createRoot } from "react-dom/client";
import { decodeDoc } from "./link";
import { render, titleOf } from "./render";
import { channel, currentFileId, loadDoc, saveDoc } from "./store";

appos.setName("Markdown");

const SAVE_MS = 400;

let id = "dev";
let text = "";
let editing = false;
/** False until the document is read: the page shows neither the document nor the text box before. */
let started = false;
let message = "";
let saveTimer: ReturnType<typeof setTimeout> | undefined;
let statusTimer: ReturnType<typeof setTimeout> | undefined;
let lastTitle: string | undefined;
/** The cloud copy, once this document is a live file. */
let live: LiveText | undefined;
/** The text box, while editing. */
let editor: HTMLTextAreaElement | null = null;
let picker: HTMLInputElement | null = null;

/** What the page shows. A new object on every change, which redraws it. */
let view = { text, editing, started, message };
const redraws = new Set<() => void>();
function redraw() {
  view = { text, editing, started, message };
  for (const r of redraws) r();
}

function say(next: string, ms = 1600) {
  message = next;
  redraw();
  clearTimeout(statusTimer);
  if (ms) statusTimer = setTimeout(() => ((message = ""), redraw()), ms);
}

function nameFile() {
  const title = titleOf(text);
  document.title = title ?? "Markdown";
  if (title && title !== lastTitle) {
    lastTitle = title;
    void appos.setTitle(title).catch(() => {});
  }
}

function setEditing(on: boolean) {
  if (editing && !on) void flush();
  editing = on;
  // A text box already showing takes the text (one that opens starts with it, focused: editorRef).
  if (on && editor) {
    if (editor.value !== text) editor.value = text;
    editor.focus();
  }
  redraw();
}

async function flush() {
  if (!saveTimer) return;
  clearTimeout(saveTimer);
  saveTimer = undefined;
  await saveDoc(id, text);
  live?.save(text);
  nameFile();
  say("Saved");
}

/** Someone else changed the live file: show their text, unless we're mid-edit (ours wins then). */
function applyRemote(incoming: string) {
  if (saveTimer || incoming === text) return;
  text = incoming;
  void saveDoc(id, text);
  nameFile();
  if (editing && editor) {
    const { selectionStart, selectionEnd } = editor;
    editor.value = text;
    editor.setSelectionRange(Math.min(selectionStart, text.length), Math.min(selectionEnd, text.length));
  }
  redraw();
}

function attach(file: LiveText) {
  live = file;
  document.body.dataset.live = "";
  file.onChange(applyRemote);
  file.onStatus((s) => {
    if (s.state === "offline" || s.state === "error") say(s.message, 0);
    else if (s.state === "live" && message.startsWith("Can't reach")) say("Back online");
  });
}

function typed(value: string) {
  text = value;
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => void flush(), SAVE_MS);
}

/** Puts `incoming` here when this document is empty, else in a new file. */
async function place(incoming: string) {
  if (!text.trim()) {
    text = incoming;
    await saveDoc(id, text);
    live?.save(text);
    nameFile();
    setEditing(false);
    return;
  }
  try {
    const made = await appos.newLiveFile();
    if (made) await saveDoc(made.id, incoming);
  } catch {
    say("Open Markdown from appOS to make new documents.");
  }
}

async function importFile(file: File) {
  if (file.size > 1024 * 1024) return say("That file is over 1 MB.");
  await place(await file.text());
}

async function newDocument() {
  try {
    await appos.newLiveFile();
  } catch {
    say("Open Markdown from appOS to make new documents.");
  }
}

async function copyLink() {
  await flush();
  if (!text.trim()) return say("Nothing to share yet.");
  let url: string;
  try {
    if (live) url = live.url;
    else {
      url = (await appos.shareFile(text)).url;
      const file = await appos.liveText();
      if (file) {
        attach(file);
        await file.loaded();
      }
    }
  } catch (e) {
    return say(e instanceof Error && e.message ? e.message : "Couldn't share this document.", 4000);
  }
  try {
    await navigator.clipboard.writeText(url);
  } catch {
    // Frames without clipboard access: the older copy command still works.
    const area = Object.assign(document.createElement("textarea"), { value: url });
    area.style.cssText = "position:fixed;opacity:0";
    document.body.append(area);
    area.select();
    const ok = document.execCommand("copy");
    area.remove();
    if (!ok) return say("The browser blocked copying the link.");
  }
  say("Link copied. Anyone with it can open and edit this document.", 3000);
}

document.addEventListener("keydown", (e) => {
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "e") {
    e.preventDefault();
    setEditing(!editing);
  } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
    e.preventDefault();
    void flush();
  }
});

document.addEventListener("dragover", (e) => e.preventDefault());
document.addEventListener("drop", (e) => {
  const file = e.dataTransfer?.files[0];
  if (!file) return;
  e.preventDefault();
  void importFile(file);
});

addEventListener("pagehide", () => void flush());

// A file made by Import in another tab, or this file saved elsewhere.
channel.addEventListener("message", (e: MessageEvent<{ type: string; id: string }>) => {
  if (e.data?.type !== "saved" || e.data.id !== id || saveTimer) return;
  // A live file hears changes from the cloud instead.
  if (live) return;
  void loadDoc(id).then((rec) => {
    if (!rec || rec.text === text) return;
    // An empty editor (a file Import just made) switches to the document.
    const keepEditing = editing && editor?.value.trim() !== "";
    text = rec.text;
    nameFile();
    setEditing(keepEditing);
  });
});

async function start() {
  id = await currentFileId();
  const rec = await loadDoc(id);
  // A live file: the cloud's copy wins; this device's copy shows meanwhile.
  const file = await appos.liveText().catch(() => undefined);
  if (file) {
    attach(file);
    if (rec) text = rec.text;
    const first = await Promise.race([file.loaded(), new Promise<undefined>((r) => setTimeout(r, rec ? 1500 : 10_000))]);
    if (first !== undefined) {
      text = first;
      await saveDoc(id, text);
    } else {
      // Slow or offline: show what this device has, and take the cloud's text when it comes.
      void file.loaded().then((t) => applyRemote(t));
    }
  } else if (rec) text = rec.text;
  else {
    // A file link (/a/<did>/<name>#d=…) fills a new file once.
    const data = appos.launchData();
    if (data) {
      try {
        text = await decodeDoc(data);
        await saveDoc(id, text);
      } catch {
        say("This link's document could not be read.", 0);
      }
    }
  }
  nameFile();
  started = true;
  setEditing(!text.trim());
}

const subscribe = (r: () => void) => (redraws.add(r), () => void redraws.delete(r));
// The same functions every time, so React calls them only as the element comes and goes.
const editorRef = (el: HTMLTextAreaElement | null) => {
  editor = el;
  el?.focus();
};
const pickerRef = (el: HTMLInputElement | null) => void (picker = el);

function Markdown() {
  const v = useSyncExternalStore(subscribe, () => view);
  return (
    <div className="flex h-dvh flex-col">
      <header className="flex min-h-bar shrink-0 items-center gap-1 border-b bg-background px-2 pt-[env(safe-area-inset-top)]">
        <Button variant="ghost" size="sm" title="New document" onClick={() => void newDocument()}>
          New
        </Button>
        <Button variant="ghost" size="sm" title="Open a .md file into this document" onClick={() => picker?.click()}>
          Import
        </Button>
        <Button variant="ghost" size="sm" title="Copy a link: anyone with it can open and edit this document" onClick={() => void copyLink()}>
          Copy link
        </Button>
        <span className="status min-w-0 flex-1 truncate px-1 text-right text-meta text-muted-foreground" role="status" aria-live="polite">
          {v.message}
        </span>
        <Button variant={v.editing ? "default" : "outline"} size="sm" className="min-w-16" aria-pressed={v.editing} title="Edit (⌘E)" onClick={() => setEditing(!editing)}>
          {v.editing ? "Done" : "Edit"}
        </Button>
        <input
          ref={pickerRef}
          type="file"
          accept=".md,.markdown,.txt,text/markdown,text/plain"
          hidden
          onChange={(e) => {
            const file = e.currentTarget.files?.[0];
            e.currentTarget.value = "";
            if (file) void importFile(file);
          }}
        />
      </header>
      <main className="flex min-h-0 flex-1 flex-col overflow-auto">
        {v.started &&
          (v.editing ? (
            <textarea
              ref={editorRef}
              className="editor"
              defaultValue={v.text}
              spellCheck
              aria-label="Markdown"
              placeholder={"# Title\n\nWrite or paste Markdown here, or drop a .md file."}
              onInput={(e) => typed(e.currentTarget.value)}
            />
          ) : (
            // render() escapes raw HTML and keeps only safe links (render.ts).
            <article className="doc prose" dangerouslySetInnerHTML={{ __html: render(v.text) }} />
          ))}
      </main>
    </div>
  );
}

createRoot(document.getElementById("root")!).render(<Markdown />);
void start();
