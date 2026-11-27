// Markdown on appOS: each file is one document. View renders it; Edit is
// a plain textarea that saves as you type. The first H1 names the file on
// Home and in Recent. New makes another file; Import and drop fill an empty
// document, or open the text as a new one. Copy link moves the document to
// the appOS cloud as a live file (no account; the link is the key) and copies
// its short link: anyone who opens it sees the document and edits it live.
import { appos, type LiveText } from "appos-client";
import { decodeDoc } from "./link";
import { render, titleOf } from "./render";
import { channel, currentFileId, loadDoc, saveDoc } from "./store";
import "./styles.css";

appos.setName("Markdown");

const SAVE_MS = 400;
const $ = <T extends Element>(sel: string) => document.querySelector<T>(sel)!;
const doc = $<HTMLElement>(".doc");
const editor = $<HTMLTextAreaElement>(".editor");
const editButton = $<HTMLButtonElement>('[data-action="edit"]');
const status = $<HTMLElement>(".status");
const picker = $<HTMLInputElement>('input[type="file"]');

let id = "dev";
let text = "";
let editing = false;
let saveTimer: ReturnType<typeof setTimeout> | undefined;
let statusTimer: ReturnType<typeof setTimeout> | undefined;
let lastTitle: string | undefined;
/** The cloud copy, once this document is a live file. */
let live: LiveText | undefined;

function say(message: string, ms = 1600) {
  status.textContent = message;
  clearTimeout(statusTimer);
  if (ms) statusTimer = setTimeout(() => (status.textContent = ""), ms);
}

function nameFile() {
  const title = titleOf(text);
  document.title = title ?? "Markdown";
  if (title && title !== lastTitle) {
    lastTitle = title;
    void appos.setTitle(title).catch(() => {});
  }
}

function show() {
  editButton.textContent = editing ? "Done" : "Edit";
  editButton.setAttribute("aria-pressed", String(editing));
  editor.hidden = !editing;
  doc.hidden = editing;
  if (editing) {
    if (editor.value !== text) editor.value = text;
    editor.focus();
  } else {
    doc.innerHTML = render(text);
  }
}

function setEditing(on: boolean) {
  if (editing && !on) void flush();
  editing = on;
  show();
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
  if (editing) {
    const { selectionStart, selectionEnd } = editor;
    editor.value = text;
    editor.setSelectionRange(Math.min(selectionStart, text.length), Math.min(selectionEnd, text.length));
  } else {
    doc.innerHTML = render(text);
  }
}

function attach(file: LiveText) {
  live = file;
  document.body.dataset.live = "";
  file.onChange(applyRemote);
  file.onStatus((s) => {
    if (s.state === "offline" || s.state === "error") say(s.message, 0);
    else if (s.state === "live" && status.textContent?.startsWith("Can't reach")) say("Back online");
  });
}

editor.addEventListener("input", () => {
  text = editor.value;
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => void flush(), SAVE_MS);
});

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

const actions: Record<string, () => void | Promise<void>> = {
  edit: () => setEditing(!editing),
  new: async () => {
    try {
      await appos.newLiveFile();
    } catch {
      say("Open Markdown from appOS to make new documents.");
    }
  },
  import: () => picker.click(),
  link: async () => {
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
  },
};

document.addEventListener("click", (e) => {
  const action = (e.target as Element).closest<HTMLElement>("[data-action]")?.dataset.action;
  if (action && actions[action]) void actions[action]();
});

picker.addEventListener("change", () => {
  const file = picker.files?.[0];
  picker.value = "";
  if (file) void importFile(file);
});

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
    const keepEditing = editing && editor.value.trim() !== "";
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
  setEditing(!text.trim());
}

void start();
