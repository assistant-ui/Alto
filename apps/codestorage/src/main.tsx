// Forge on Alto: each file is one git repository. On the server (a
// file in the Alto cloud), the file's LiveWorker holds it and is its git
// server (backend/); this page reads and writes it there (server.ts). A file
// from before, on this device, keeps its repository here (git.ts over
// IndexedDB) until it is opened signed in, when it moves to the server in place.
//
// The pages are a code host's: Code is the repository's home (its files, each
// with the commit that last changed it, the README under them, and About on
// the side), its folders and files; Commits lists history by day and shows a
// commit's diff; Branches makes, switches and deletes branches; Insights
// shows commits over time, the people and the languages; Clone gives the git
// address and tokens; Repositories lists your repositories and the ones you opened lately (alto.files.list(),
// recent()).
// Edits, new files, uploads and deletes collect as changes until Commit
// writes them as one commit.
// Drawn with alto-ui, as nomOS and the Board are. A page is made from what it
// reads, then shown whole (render()); its slower parts (the last commit on each
// file, counts) fill in as they come.
import "../shared/buffer";
import "./styles.css";
import { alto, CloudError, type AppFile, type LiveWorker } from "@alto-os/sdk";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  copyText,
  Button,
  cn,
  ConfirmButton,
  confirm,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  Input,
  PANEL,
  Popover,
  PopoverContent,
  PopoverTrigger,
  SEGMENT,
  SEGMENT_ON,
  SEGMENTS,
  Textarea,
} from "alto-ui";
import {
  BookMarked,
  BookOpen,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChartColumn,
  Cloud,
  Code,
  Copy,
  Download,
  File as FileIcon,
  FilePlus,
  Folder,
  FolderUp,
  GitBranch,
  GitCommitHorizontal,
  History,
  KeyRound,
  Laptop,
  LoaderCircle,
  Pencil,
  Plus,
  RotateCcw,
  Terminal,
  Trash2,
  Upload,
  Users,
  X,
  type LucideIcon,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { asText, formatSize, imageType, imageUrl } from "../shared/content";
import { onPageAway } from "alto-ui/on-page-away";
import { DiffRows, LineCounts } from "alto-ui/diff";
import { commitFirst, composing, escapes } from "alto-ui/keys";
import { openAtFirst } from "alto-ui/diff-counts";
import { fileDiff } from "./file-diff";
import type { RepoFs } from "../shared/fs";
import { cleanPath, DEFAULT_BRANCH, isSubmodule, madeBy, OBJECT_MAX, Repo, type Activity, type Author, type Commit, type Entry, type FileChange, type LanguageBytes } from "../shared/git";
import { highlight } from "alto-ui/highlight";
import { ownKept, type Own } from "alto-ui/own-kept";
import { filesFromPick, filesFromZip, nameFrom } from "./importer";
import { CommitsChart, ContributorsList, LanguageBar } from "./insights";
import { pageOf, scrollToSection } from "./markdown";
import { htmlOf, TooMuch } from "./markdown-html";
import { bringIn, MoveFailed } from "./move";
import { ServerRepo, type GitToken } from "./server";
import { channel, deleteRepo, getMeta, hasRepo, loadFiles, openFs, putMeta, type RepoMeta } from "./store";
import { together, tooBig } from "./there";
import { blobId, claim, DOUBT, isNothing, movedOut, nothing, notTheirs, pageLock, part, since, unclaimed, write, type Kept, type Staged } from "./staged";
import { beside, same } from "../shared/versions";
import { ago } from "alto-ui/ago";
import { Boundary } from "alto-ui/boundary";
import { hasMarks, MARKS_NOTE, showMarks } from "alto-ui/hidden-marks";
import { isQuick, tooMuch, unkerned } from "alto-ui/markdown-limits";
import { withoutPictures } from "alto-ui/markdown-pictures";
import { within } from "alto-ui/within";
import { Avatar, dayOf, fullDate, isTime, plural, When, whoOf } from "./ui";

type View = "code" | "history" | "branches" | "insights" | "clone" | "repos";
/** Changes not committed yet: a path's new bytes, or null for deleted. */
type Status = "added" | "modified" | "deleted";

const NEW_NAME = "New repository";
/** The name a file was given in New, if it was: not the shell's own default (the app's name, now or before Dec 22, 2026, maybe numbered). */
const typedName = (title?: string) => {
  const name = title?.replace(/\s+/g, " ").trim().slice(0, 80);
  return name && !/^(Forge|CodeStorage)( \d+)?$/.test(name) ? name : undefined;
};
const AUTHOR_KEY = "codestorage:author";
const SHOW_MAX = 2 * 1024 * 1024;
const HIGHLIGHT_MAX = 512 * 1024;
const MARK: Record<Status, string> = { added: "A", modified: "M", deleted: "D" };
const README = /^readme(\.(md|markdown|mdown|txt|rst))?$/i;
const isMarkdown = (path: string) => /\.(md|markdown|mdown)$/i.test(path);

const enc = (s: string) => new TextEncoder().encode(s);

let id = "dev";
let repo: Repo<RepoFs> | ServerRepo;
/** A repository on this device (git over IndexedDB). */
let local: Repo<RepoFs> | undefined;
/** A repository on the server: its LiveWorker holds it. */
let server: ServerRepo | undefined;
let worker: LiveWorker | undefined;
/** Open to git from the web (alto.requestOpenWeb()), and its address once it has one. */
let openWeb: { url?: string; since: number } | null = null;
/** On a host other than the Alto cloud, which has no addresses yet. */
let otherHost = false;
/** A token just made: shown once. */
let freshToken: string | undefined;
let meta: RepoMeta;
let branch = DEFAULT_BRANCH;
let branchNames: string[] = [];
let defaultBranch = DEFAULT_BRANCH;
let head: string | undefined;
/** A viewer of a shared repository reads it only. */
let canWrite = true;
let view: View = "code";
let changes: Staged = new Map();
/** What each changed path was (its blob id, or null: none) on the head it was first changed on: put() notes it. */
let bases = new Map<string, string | null>();
let message = "";
/** Where Code is: a folder ("" is the top), or a file. */
let path = "";
let isFile = false;
/** Making a new file in this folder. */
let creating: string | undefined;
let editing = false;
/** A file shown as plain text, or a Markdown file as its source. */
let raw = false;
let source = false;
let naming = false;
let editingAuthor = false;
let editingDescription = false;
/** Changes that no person's name is on are here (staged.ts): "ask" whether they are theirs, "no" once they said they aren't. */
let someones: "ask" | "no" | undefined;
/** Which ones that question, and their answer, is about. */
let asked: string[] = [];
/** The commit Commits shows, if one. */
let shownCommit: string | undefined;
/** The file or folder Commits lists the history of. */
let historyPath: string | undefined;
let historyIsFile = false;
let status = "";
let statusTimer: ReturnType<typeof setTimeout> | undefined;
let draftTimer: ReturnType<typeof setTimeout> | undefined;

/**
 * The page as render() last made it, and the changes under it. A page at a new `place` is drawn fresh; one drawn again
 * at the same place (a change undone in the bar, a return to the tab) keeps what's typed in it, an open editor's text
 * and its undo included.
 */
let page: { place: string; node: ReactNode } = { place: "", node: null };
let bar: { n: number; items: { path: string; status: Status }[] } | undefined;
let started = false;
/** Why the repository didn't open: shown with Try again in place of the page. */
let openFailed: string | undefined;
/** An upload waits on this question: it would replace files with changes not committed yet. */
let asking: { paths: string[]; answer: (a: Answer) => void } | undefined;
type Answer = "replace" | "both" | "cancel";

const snapshot = () => ({ status, naming, view, page, bar, started, openFailed, asking, someones, name: meta?.name ?? "", branches: branchNames.length, moved: !!meta?.movedTo });
let shown = snapshot();
const redraws = new Set<() => void>();
function redraw() {
  shown = snapshot();
  for (const r of redraws) r();
}

function say(text: string, ms = 2400) {
  status = showMarks(text);
  redraw();
  clearTimeout(statusTimer);
  if (ms) statusTimer = setTimeout(() => ((status = ""), redraw()), ms);
}
/** An error stays until the next note: the server's words say what to do, and take more than a glance. */
const fail = (e: unknown) => say(e instanceof Error ? e.message : String(e), 0);

// --- The committed tree, by folder, for the head being shown

const treeAt = (commit: string | undefined, dir: string): Promise<Map<string, Entry>> =>
  commit ? repo.list(commit, dir).then((es) => new Map(es.map((e) => [e.name, e]))) : Promise.resolve(new Map());

let folders = new Map<string, Promise<Map<string, Entry>>>();
function committed(dir: string): Promise<Map<string, Entry>> {
  let got = folders.get(dir);
  if (!got) {
    got = treeAt(head, dir);
    const mine = got;
    folders.set(dir, got);
    // One that couldn't be read is asked for again the next time.
    got.catch(() => folders.get(dir) === mine && folders.delete(dir));
  }
  return got;
}
const parentDir = (p: string) => p.slice(0, Math.max(0, p.lastIndexOf("/")));
const baseName = (p: string) => p.slice(p.lastIndexOf("/") + 1);
/** What the head shown has at `p`: its id, or null. */
const oidAt = async (p: string) => (await committed(parentDir(p))).get(baseName(p))?.oid ?? null;

async function isCommitted(p: string) {
  return (await committed(parentDir(p))).get(baseName(p))?.type === "blob";
}

async function statusOf(p: string): Promise<Status | undefined> {
  if (!changes.has(p)) return undefined;
  if (changes.get(p) === null) return "deleted";
  return (await isCommitted(p)) ? "modified" : "added";
}

/** Shows `next` (a branch's head commit, or none before its first). */
function moveTo(next: string | undefined) {
  head = next;
  folders = new Map();
}

// --- Going places

let scroller: HTMLElement | null = null;

/** Changes where the page is, then shows it from the top. */
async function go(change: () => void) {
  change();
  await render();
  if (scroller) scroller.scrollTop = 0;
}

function openPath(p: string, file: boolean) {
  void go(() => {
    view = "code";
    path = p;
    isFile = file;
    creating = undefined;
    editing = false;
    raw = false;
    source = false;
  });
}

/** A path from a link: a folder or a file, whichever the repository has there. */
/** The section a followed link named, for the Markdown at its path (or its folder's README) to scroll to once shown. */
let linkedSection: { path: string; section: string } | undefined;

async function openLinked(p: string, section?: string) {
  linkedSection = section === undefined ? undefined : { path: p, section };
  if (!p) return openPath("", false);
  const rows = await listing(parentDir(p));
  const row = rows.find((r) => r.name === baseName(p));
  if (!row) return say(`There is no ${p} on ${branch}.`);
  openPath(p, !row.folder);
}

const openCommit = (oid: string) => void go(() => ((view = "history"), (shownCommit = oid)));

function openHistory(p?: string, file = false) {
  void go(() => {
    view = "history";
    shownCommit = undefined;
    historyPath = p || undefined;
    historyIsFile = file;
  });
}

function openView(v: View) {
  void go(() => {
    view = v;
    shownCommit = undefined;
    if (v === "history") historyPath = undefined;
    // Code goes to the repository's top, as its name does.
    if (v === "code") {
      path = "";
      isFile = false;
      creating = undefined;
      editing = false;
    }
  });
}

/** Shows the branch `next` from now on, and when the repository opens again (with the draft, which commits to it). */
function setBranch(next: string) {
  branch = next;
  try {
    localStorage.setItem(`codestorage:branch:${id}`, branch);
  } catch {
    /* remembered for this visit only */
  }
}

async function switchBranch(next: string) {
  setBranch(next);
  shownCommit = undefined;
  editing = false;
  moveTo(await repo.head(branch));
  await render();
}

// --- Changes

/** Whose changes the page has (own.who). None: it isn't known, or nobody is signed in. A repository on this device has the device's. */
let whose: string | undefined;
const THIS_PAGE = crypto.randomUUID();
void navigator.locks?.request(pageLock(THIS_PAGE), () => new Promise(() => {}));
/** Where they are kept (staged.ts). */
const slot = () => (local ? id : `${id}\n${whose ?? DOUBT + THIS_PAGE}`);
/** They are as they were kept here last, by this window or another: what differs is still to be kept. */
let kept: { at: Kept } = { at: nothing() };
/** Counts whose they are: what a save for the one before answers isn't for this page any more. */
let era = 0;
let saves: Promise<unknown> = Promise.resolve();

/** Keeps them after what goes on now; `ms` later for a message being typed, as each save writes all of them. */
function draftSoon(ms = 0) {
  clearTimeout(draftTimer);
  draftTimer = setTimeout(() => void saveStaged().then((others) => (others ? render() : undefined)).catch(fail), ms);
}
// Back from the browser's back/forward cache: what was put down as it went is taken in before it is changed again.
addEventListener("pageshow", (e: PageTransitionEvent) => e.persisted && started && void saveStaged().catch(fail));
// Nothing staged waits for a page that goes.
const saveNow = () => void (started && !isNothing(since(kept.at, { changes, bases, message })) && saveStaged().catch(() => {}));
onPageAway(saveNow, () => started && part(slot(), THIS_PAGE, since(kept.at, { changes, bases, message })));

/** The commit message's box while an input method composes in it. One that was drawn anew since isn't on the page. */
let composingIn: HTMLInputElement | undefined;
/** The box has one line. */
const oneLine = (text: string) => text.replaceAll("\n", " ");
/**
 * Another window's or device's words come into the commit message, at once also in its box: a letter typed next is typed with
 * them there, and the box keeps the focus, which one drawn anew wouldn't. False where no box is on the page.
 */
function takeMessage(next: string): boolean {
  const mine = message;
  message = next;
  const box = document.querySelector<HTMLInputElement>("[data-commit-message]");
  if (!box) return false;
  const { selectionStart, selectionEnd } = box;
  box.value = oneLine(next);
  if (box !== document.activeElement) return true;
  // Where the person's own line is now.
  const by = Math.max(0, `\n${next}\n`.lastIndexOf(`\n${mine}\n`));
  box.setSelectionRange((selectionStart ?? mine.length) + by, (selectionEnd ?? mine.length) + by);
  return true;
}

/** Keeps what the page changed, and takes what another window did meanwhile: whether there was any. `committed`: as staged.ts has it. */
function saveStaged(committed?: ReadonlyMap<string, string | null>): Promise<boolean> {
  clearTimeout(draftTimer);
  const at = slot();
  const of = era;
  const now = () => ({ changes: new Map(changes), bases: new Map(bases), message });
  let was = now();
  // Theirs whose changes these are, also once the page is somebody else's.
  const mine = kept;
  const run = saves.then(async () => {
    // Against what the save before this one left: what was taken back while that was on its way goes, too.
    if (of === era) was = now();
    const change = { ...since(mine.at, was), committed };
    const there = await write(id, at, change);
    if (!isNothing(change)) {
      channel.postMessage({ type: "draft", id, at });
      // A message a moment after its last word, a file at once.
      if (of === era) togetherSoon(change.put.length || change.drop.length || committed ? 0 : 1000);
    }
    // What the page has seen by now: with the turn over, only what it wrote itself.
    mine.at = of === era ? there : was;
    if (of !== era) return false;
    const next = new Map(changes);
    let others = false;
    for (const p of new Set([...was.changes.keys(), ...there.changes.keys()])) {
      // Changed again since: the next save's, over what the page had. Another's text there it hasn't seen.
      if (changes.has(p) !== was.changes.has(p) || changes.get(p) !== was.changes.get(p)) {
        if (was.changes.has(p)) there.changes.set(p, was.changes.get(p)!);
        else there.changes.delete(p);
        continue;
      }
      if (!there.changes.has(p)) others = next.delete(p) || others;
      else if (next.has(p) && same(next.get(p), there.changes.get(p)) && (!there.bases.has(p) || there.bases.get(p) === bases.get(p))) there.changes.set(p, next.get(p)!);
      else {
        next.set(p, there.changes.get(p)!);
        if (there.bases.has(p)) bases.set(p, there.bases.get(p)!);
        others = true;
      }
    }
    if (others) changes = next;
    // While an input method composes, too: the next save brings the other's words.
    if (message !== was.message || composingIn?.isConnected) there.message = was.message;
    else if (message !== there.message && !takeMessage(there.message)) others = true;
    // One kept before bases were: its changes count as made on the head shown now. Where that can't be read it stays without
    // one, which a commit asks about (movedUnder): thrown here, the repository wouldn't open.
    for (const p of [...changes.keys()]) {
      if (bases.has(p)) continue;
      const was = await oidAt(p).catch(() => undefined);
      if (was !== undefined && !bases.has(p)) bases.set(p, was);
    }
    return others;
  });
  saves = run.catch(() => {});
  return run;
}

/** Where the person's changes are besides this browser: on the server too, or why not. */
let there: "saved" | "saving" | "slow" | "offline" | "full" = "saved";
let thereTimer: ReturnType<typeof setTimeout> | undefined;
let thereRun: Promise<void> | undefined;
const sayThere = (next: typeof there) => {
  if (there !== next) ((there = next), redraw());
};
/** Brings this device's and the server's together (there.ts), `ms` from now. A repository of this device has no other place. */
function togetherSoon(ms = 0) {
  if (!server || !whose || whose === "nobody") return;
  clearTimeout(thereTimer);
  thereTimer = setTimeout(() => void bringTogether(), ms);
}
async function bringTogether() {
  // One at a time: what changed meanwhile goes with the next.
  if (thereRun) return void thereRun.finally(() => togetherSoon());
  const of = era;
  const at = slot();
  if (!server || !whose) return;
  if (there === "saved") there = "saving";
  const slow = setTimeout(() => of === era && there === "saving" && sayThere("slow"), 2000);
  // Whose it is and where it is kept go together, whoever is there once it is its turn.
  const as = whose.slice(whose.indexOf(" ") + 1);
  const run = async () => (of === era ? together(server!, id, at, as, canWrite) : undefined);
  thereRun = (async () => {
    try {
      // Two windows of theirs would each send the same.
      await (navigator.locks ? navigator.locks.request(`codestorage:there:${at}`, run) : run());
      channel.postMessage({ type: "draft", id, at });
      if (of !== era) return;
      sayThere("saved");
      if (await saveStaged()) await render();
    } catch (e) {
      if (of !== era) return;
      const code = e instanceof CloudError ? e.code : "";
      if (code === "draft-full" || code === "draft-file") return sayThere("full");
      // Somebody else is signed in: Alto starts the page again.
      if (code === "another-person") return;
      if (code === "forbidden" && canWrite) {
        // Made a viewer while this was open.
        canWrite = (await server!.refs(true).catch(() => undefined))?.role !== "viewer";
        if (!canWrite) return (togetherSoon(1000), await render());
      }
      sayThere("offline");
      togetherSoon(code === "access-changed" ? 1000 : 30_000);
    } finally {
      clearTimeout(slow);
    }
  })();
  await thereRun.finally(() => (thereRun = undefined));
}
addEventListener("online", () => started && togetherSoon());

/** It moved here from this device as they opened it, so its changes are theirs. */
let adopted = false;
/** The page has the changes of who it is now: what it has from before that was known goes along, never to somebody else. */
async function followStaged() {
  const now = own.who();
  // Nobody's are the page's alone: whoever isn't signed in next may be somebody else.
  if (local || now === undefined || now === "nobody" || now === whose) return;
  const before = slot();
  const theirs = whose === undefined;
  if (!theirs) await saveStaged().catch(() => {});
  if (own.who() !== now) return;
  era++;
  whose = now;
  kept = { at: nothing() };
  const along = { changes: new Map(changes), bases, message };
  if (!theirs) ((changes = new Map()), (bases = new Map()), (message = ""));
  const of = era;
  if (adopted) await claim(id, now);
  await saveStaged();
  // Kept under their name by now. What else is there stays, and is asked about.
  if (theirs) await movedOut(id, before, along);
  if (of !== era) return;
  togetherSoon();
  await askWhose(now);
}
async function askWhose(who: string) {
  const ids = canWrite ? await unclaimed(id, who) : [];
  if (who !== whose) return;
  asked = ids;
  someones = ids.length ? "ask" : undefined;
}
/** They said whether those are theirs. */
async function answerWhose(mine: boolean | "undo") {
  const who = whose;
  // As they are at the press.
  const ids = asked;
  if (!who) return;
  if (mine === true) {
    await saveStaged();
    await claim(id, who, ids);
    channel.postMessage({ type: "draft", id, at: slot() });
    await saveStaged();
    await askWhose(who);
  } else {
    await notTheirs(id, who, ids, mine === false);
    if (who === whose) someones = mine === false ? "no" : "ask";
  }
  await render();
}

/** Changes `p` to `data`; `was`, what the head shown has there (oidAt), is its base if this is its first change. */
function put(p: string, data: Uint8Array | null, was: string | null) {
  if (!changes.has(p)) bases.set(p, was);
  changes.set(p, data);
}

/** Changed paths that `tip` has other than as they were when first changed: each one's id there now (or null). */
async function movedUnder(tip: string | undefined): Promise<Map<string, string | null>> {
  const trees = new Map<string, Promise<Map<string, Entry>>>();
  const tree = (dir: string) => {
    if (!trees.has(dir)) trees.set(dir, tip === head ? committed(dir) : treeAt(tip, dir));
    return trees.get(dir)!;
  };
  const now = await Promise.all([...changes.keys()].map(async (p) => [p, (await tree(parentDir(p))).get(baseName(p))?.oid ?? null] as const));
  return new Map(now.filter(([p, oid]) => oid !== bases.get(p)));
}

const named = (paths: string[]) => showMarks(paths.length > 3 ? `${paths.slice(0, 3).join(", ")} and ${paths.length - 3} more` : paths.join(", "));

/** Counts edits kept, undone or dropped: one finishing after a later one (a slow ⌘S, then another) stages nothing. */
let edits = 0;

async function stage(p: string, data: Uint8Array | null) {
  const committedFile = await isCommitted(p);
  if (data === null && !committedFile) changes.delete(p);
  else put(p, data, await oidAt(p));
  draftSoon();
}

/**
 * Stages `text`, typed over `from` (the bytes edited), written as `from` was: a text box gives back LF line endings
 * and no byte order mark, so a file whose lines all end in CRLF keeps them, and one with a mark keeps it.
 */
async function stageText(p: string, text: string, from: Uint8Array): Promise<boolean> {
  const mine = ++edits;
  const was = new TextDecoder().decode(from);
  const crlf = was.includes("\r\n") && !/(^|[^\r])\n/.test(was);
  const bom = from[0] === 0xef && from[1] === 0xbb && from[2] === 0xbf;
  const bytes = enc((bom ? "\uFEFF" : "") + (crlf ? text.replace(/\r?\n/g, "\r\n") : text));
  const base = head && (await isCommitted(p)) ? await repo.read(head, p) : undefined;
  const baseOid = await oidAt(p);
  if (mine !== edits) return false;
  if (base && base.byteLength === bytes.byteLength && base.every((b, i) => b === bytes[i])) changes.delete(p);
  else put(p, bytes, baseOid);
  draftSoon();
  return true;
}

async function undo(p: string) {
  edits++;
  changes.delete(p);
  draftSoon();
  if (path === p) {
    editing = false;
    // An added file is gone with its change: show its folder.
    if (isFile && !(await isCommitted(p).catch(() => false))) return openPath(parentDir(p), false);
  }
  await render();
}

/** What Discard drops: the changes, and what is typed in those files and not done. An edit in any other file stays. */
const dropped = () => ({ files: [...changes.keys()], typed: listOf(own.kept<KeptEdits>(editKey())).filter((k) => k.branch === branch && changes.has(k.path)) });

function discard() {
  edits++;
  const { typed } = dropped();
  changeEdits((all) => all.filter((k) => !typed.some((d) => isOf(d.branch, d.path)(k))));
  changes = new Map();
  message = "";
  editing = false;
  draftSoon();
  void render();
}

function askDiscard() {
  const { files, typed } = dropped();
  const also = typed.length ? `, and what you typed in ${named([...new Set(typed.map((k) => k.path))])} and didn't finish` : "";
  void confirm({ title: `Discard ${plural(files.length, "change")}?`, text: `Your changes and commit message are dropped${also}. This can't be undone.`, action: "Discard" }).then((yes) => yes && discard());
}

/** Who commits: the person's alone, as the next one would commit in their name. */
function readAuthor(): Author | undefined {
  const a = own.kept<Author>(AUTHOR_KEY);
  return a?.name && a.email ? a : undefined;
}

let committing = false;
/** Commits the changes; `typed` is the author asked for in the bar, else the one kept. */
async function commit(typed?: { name: HTMLInputElement; email: HTMLInputElement }) {
  if (committing) return;
  const author = typed ? { name: typed.name.value.trim(), email: typed.email.value.trim() } : readAuthor();
  if (!author?.name || !author.email) {
    (author?.name ? typed?.email : typed?.name)?.focus();
    return say("Add your name and email: git records them with each commit.");
  }
  if (!message.trim()) {
    document.querySelector<HTMLInputElement>("[data-commit-message]")?.focus();
    return say("Write a commit message.");
  }
  committing = true;
  say(`Committing ${plural(changes.size, "change")}…`, 0);
  try {
    // The changes go on `tip` only (expect): a path a commit since changed under them stops the commit, once. It then
    // counts as changed on `tip`, so committing again puts this version over theirs.
    const tip = await repo.head(branch);
    const moved = await movedUnder(tip);
    if (moved.size) {
      for (const [p, oid] of moved) bases.set(p, oid);
      draftSoon();
      moveTo(tip);
      say(`${named([...moved.keys()])} changed on ${branch} since your edit. Commit again to keep your version.`, 0);
      return void (await render());
    }
    const [staged, said] = [new Map(changes), message];
    const oid = await repo.commit({ branch, message: said, author, changes: staged, expect: tip ?? null });
    own.keep(AUTHOR_KEY, author);
    editingAuthor = false;
    // What was staged or written meanwhile, here or in another window, isn't in it.
    changes = new Map([...changes].filter(([p, data]) => !staged.has(p) || !same(staged.get(p), data)));
    if (message === said) message = "";
    editing = false;
    // One of them changed again, here or there, was changed on this commit: at the next, nobody else has changed it since.
    const blobs = new Map(await Promise.all([...staged].map(async ([p, data]) => [p, data && (await blobId(data))] as const)));
    for (const [p, blob] of blobs) if (changes.has(p)) bases.set(p, blob);
    await saveStaged(blobs);
    moveTo(oid);
    say(`Committed ${oid.slice(0, 7)} to ${branch}.`);
    await render();
  } catch (e) {
    fail(e);
  } finally {
    committing = false;
    redraw();
  }
}

// --- Files in and out

function pick({ accept = "", multiple = false, folder: dir = false } = {}): Promise<File[]> {
  return new Promise((resolve) => {
    const input = Object.assign(document.createElement("input"), { type: "file", hidden: true, accept, multiple });
    input.webkitdirectory = dir;
    const done = () => {
      resolve([...(input.files ?? [])]);
      input.remove();
    };
    input.addEventListener("change", done);
    input.addEventListener("cancel", done);
    document.body.append(input);
    input.click();
  });
}

function download(name: string, bytes: Uint8Array) {
  const url = URL.createObjectURL(new Blob([bytes as Uint8Array<ArrayBuffer>], { type: "application/octet-stream" }));
  Object.assign(document.createElement("a"), { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

const sameBytes = (a: Uint8Array, b: Uint8Array) => a.byteLength === b.byteLength && a.every((x, i) => x === b[i]);

/** Asks whether an upload replaces `paths`, files with changes not committed yet, goes beside them, or doesn't happen. */
function ask(paths: string[]): Promise<Answer> {
  return new Promise((resolve) => {
    asking = {
      paths,
      answer: (a) => {
        asking = undefined;
        redraw();
        resolve(a);
      },
    };
    redraw();
  });
}

/** `p` renamed "name (copy).ext", or "(copy 2)" and on, to a path nothing has: no committed file, change or upload. */
async function copyPath(p: string, taken: Map<string, Uint8Array>): Promise<string> {
  const dir = parentDir(p);
  const name = baseName(p);
  const dot = name.lastIndexOf(".");
  const [stem, ext] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ""];
  const there = await committed(dir);
  for (let n = 1; ; n++) {
    const next = `${dir ? `${dir}/` : ""}${stem} (copy${n > 1 ? ` ${n}` : ""})${ext}`;
    if (!taken.has(next) && changes.get(next) == null && !there.has(baseName(next))) return next;
  }
}

/** Stages uploaded files; a file with changes not committed yet is replaced only once the person says so. False: cancelled. */
async function stageFiles(files: Map<string, Uint8Array>, into: string, label: string): Promise<boolean> {
  if (!files.size) {
    say("There were no files to add.");
    return false;
  }
  const at = new Map([...files].map(([p, data]) => [into ? `${into}/${p}` : p, data]));
  const clash = [...at].filter(([p, data]) => {
    const had = changes.get(p);
    return had != null && !sameBytes(had, data);
  });
  if (clash.length) {
    const answer = await ask(clash.map(([p]) => p));
    if (answer === "cancel") {
      say("Nothing was uploaded.");
      return false;
    }
    if (answer === "both")
      for (const [p, data] of clash) {
        at.delete(p);
        at.set(await copyPath(p, at), data);
      }
  }
  // All of them or none: a folder that can't be read throws before the first is staged.
  const was = new Map(await Promise.all([...at.keys()].map(async (p) => [p, await oidAt(p)] as const)));
  for (const [p, data] of at) put(p, data, was.get(p) ?? null);
  if (!message) message = label;
  draftSoon();
  say(`${files.size} ${files.size === 1 ? "file" : "files"} ready to commit.`);
  await go(() => {
    view = "code";
    path = into;
    isFile = false;
    creating = undefined;
    editing = false;
  });
  return true;
}

/** A repository named "New repository" takes the name of what was imported into it. */
async function nameAfter(fileName: string) {
  const name = nameFrom(fileName);
  if (meta.name === NEW_NAME && name) await rename(name);
}

const imports = {
  async zip(into = "") {
    const [file] = await pick({ accept: ".zip,application/zip" });
    if (!file) return;
    try {
      if (await stageFiles(filesFromZip(new Uint8Array(await file.arrayBuffer())), into, `Import ${file.name}`)) await nameAfter(file.name);
    } catch (e) {
      fail(e);
    }
  },
  async folder(into = "") {
    const files = await pick({ folder: true, multiple: true });
    if (!files.length) return;
    const top = (files[0]!.webkitRelativePath || files[0]!.name).split("/")[0]!;
    try {
      // Into an empty repository the folder is the project; into a folder of one, it keeps its name.
      if ((await stageFiles(await filesFromPick(files, { keepTop: !!head }), into, `Import ${top}`)) && !head) await nameAfter(top);
    } catch (e) {
      fail(e);
    }
  },
  async files(into = "") {
    const files = await pick({ multiple: true });
    if (!files.length) return;
    try {
      await stageFiles(await filesFromPick(files, { keepTop: true }), into, files.length === 1 ? `Add ${files[0]!.name}` : `Add ${files.length} files`);
    } catch (e) {
      fail(e);
    }
  },
  async bundle() {
    const [file] = await pick({ accept: ".bundle,.git" });
    if (!file) return;
    say(`Importing ${file.name}…`, 0);
    try {
      await repo.importBundle(new Uint8Array(await file.arrayBuffer()));
      branch = await repo.defaultBranch();
      moveTo(await repo.head(branch));
      await nameAfter(file.name);
      const n = (await repo.branches()).length;
      say(`Imported ${n} ${n === 1 ? "branch" : "branches"} with their history.`);
      await render();
    } catch (e) {
      fail(e);
    }
  },
};

async function downloadBundle() {
  try {
    const bytes = await repo.exportBundle();
    if (!bytes) return say("Commit something first.");
    const file = `${slugOf(meta.name)}.bundle`;
    download(file, bytes);
    say(`Saved ${file}. Clone it with: git clone ${file}`, 6000);
  } catch (e) {
    fail(e);
  }
}

async function copy(text: string, what: string) {
  try {
    await copyText(text);
    say(`Copied the ${what}.`);
  } catch {
    say(`Select the ${what} and copy it.`);
  }
}

// --- The name

function nameFile(): Promise<void> {
  document.title = meta.name;
  redraw();
  return alto.setTitle(meta.name).catch(() => {});
}

/** The clone address again: renaming or moving the file changes it. */
async function readOpenWeb() {
  const info = worker && !otherHost ? await worker.info().catch(() => null) : null;
  if (info) openWeb = info.openWeb ?? null;
  if (openWeb && !openWeb.url) {
    // Open but no address yet (no handle until Home claims one): asking again claims the caller's, with no prompt.
    const again = await alto.requestOpenWeb().catch(() => null);
    if (again?.url) openWeb = { ...openWeb, url: again.url };
  }
}

async function rename(name: string) {
  const next = name.replace(/\s+/g, " ").trim().slice(0, 80);
  if (!next || next === meta.name) return;
  // On the server the name is the repository's (its file's title everywhere).
  if (server) await server.setName(next);
  meta = { ...meta, name: next };
  await putMeta(meta);
  // The file's name is in its address: the clone URL follows it.
  await nameFile();
  if (openWeb) await readOpenWeb();
  await render();
}

function setNaming(on: boolean) {
  naming = on;
  redraw();
}

// --- The look: boxes, rows and marks, as class strings

const PAGE = "mx-auto grid w-full max-w-7xl content-start gap-4 px-gutter pt-5 pb-10";
const NARROW = "mx-auto grid w-full max-w-3xl content-start gap-4 px-gutter pt-5 pb-10";
const TOOLBAR = "flex flex-wrap items-center gap-2";
const BOX = cn(PANEL, "overflow-hidden p-0");
const BOX_HEAD = "flex min-h-subbar flex-wrap items-center gap-2 border-b border-foreground/[0.06] bg-foreground/[0.02] px-4 py-2";
const BOX_BODY = "p-4";
const LIST = "divide-y divide-foreground/[0.06]";
const ITEM = "flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2.5";
const ITEM_CLICK = "cursor-pointer hover:bg-foreground/[0.03]";
const META = "flex flex-wrap items-center gap-1.5 text-meta text-muted-foreground";
const NOTE = "text-meta text-muted-foreground";
const PAGE_TITLE = "text-heading";
const LINK = "rounded-sm text-left outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring/50";
const SHA = "font-mono text-meta";
const EMPTY = cn(BOX, "grid justify-items-center gap-2 px-6 py-10 text-center text-muted-foreground");
const STATUS_TEXT: Record<Status, string> = {
  added: "text-emerald-600 dark:text-emerald-400",
  modified: "text-amber-600 dark:text-amber-400",
  deleted: "text-red-600 dark:text-red-400",
};
const StatusWord = ({ status }: { status: Status }) => (
  <span className={cn("font-medium", STATUS_TEXT[status])}>{status === "added" ? "Added" : status === "modified" ? "Modified" : "Deleted"}</span>
);
const STATUS_BADGE: Record<Status, string> = {
  added: "bg-emerald-500/12 text-emerald-700 dark:text-emerald-400",
  modified: "bg-amber-500/15 text-amber-700 dark:text-amber-400",
  deleted: "bg-red-500/12 text-red-700 dark:text-red-400",
};
const BADGE = "rounded-full bg-foreground/[0.06] px-2 py-px text-caption font-medium text-muted-foreground";

const summary = (c: Commit) => showMarks(c.commit.message.trim().split("\n")[0]!) || "(no message)";
const Grow = () => <span className="flex-1" />;
const Dot = () => <span aria-hidden>·</span>;

/** A button with only an icon; `label` names it, for screen readers and the tooltip. */
function IconButton({ icon: Icon, label, onClick, className }: { icon: LucideIcon; label: string; onClick: () => void; className?: string }) {
  return (
    <Button variant="ghost" size="icon-sm" aria-label={label} title={label} onClick={onClick} className={cn("text-muted-foreground hover:text-foreground", className)}>
      <Icon />
    </Button>
  );
}

/** A status: "A", "M" or "D", colored. */
const Mark = ({ st }: { st: Status }) => (
  <span title={st} className={cn("w-4 shrink-0 text-center font-mono text-meta font-semibold", STATUS_TEXT[st])}>
    {MARK[st]}
  </span>
);

const Box = ({ head, children, label, className }: { head?: ReactNode; children?: ReactNode; label?: string; className?: string }) => (
  <section aria-label={label} className={cn(BOX, className)}>
    {head && <div className={BOX_HEAD}>{head}</div>}
    {children}
  </section>
);

/** How many rows of a list are drawn at first, and with each press for more: a repository may hold any number of files. */
const ROWS = 1000;
/** Calls `row` where a Boundary round it is in time: one that throws in the list's own drawing takes the list with it. */
const Drawn = ({ row }: { row: () => ReactNode }) => row();
/** `of` as `row` draws each, ROWS at a time; one that can't be drawn says so in its own place. */
function Rows<T>({ of, name, row, more }: { of: readonly T[]; name: (one: T) => string; row: (one: T) => ReactNode; more: (button: ReactNode) => ReactNode }) {
  const [n, setN] = useState(ROWS);
  const left = of.length - n;
  return (
    <>
      {of.slice(0, n).map((one) => (
        <Boundary key={name(one)} of={one}>
          <Drawn row={() => row(one)} />
        </Boundary>
      ))}
      {left > 0 &&
        more(
          <Button variant="ghost" size="sm" className="text-muted-foreground" onClick={() => setN(n + ROWS)}>
            {left > ROWS ? `Show ${ROWS.toLocaleString("en")} more (${left.toLocaleString("en")} left)` : `Show the last ${left.toLocaleString("en")}`}
          </Button>,
        )}
    </>
  );
}

/** Above a text that has hidden direction marks. */
const Marks = ({ children = MARKS_NOTE }: { children?: string }) => <p className={cn(NOTE, "border-b border-foreground/[0.06] px-4 py-2")}>{children}</p>;

/** A box that says there's nothing here. */
const Empty = ({ children }: { children: ReactNode }) => <div className={EMPTY}>{children}</div>;

// --- Shared pieces

/** A row in a popover (the branch picker, Clone), drawn as a menu's item is. */
const POP_ITEM =
  "flex w-full min-h-item items-center gap-1.5 rounded-control px-1.5 py-1 text-left outline-none hover:bg-accent focus-visible:bg-accent [&_svg]:size-4 [&_svg]:shrink-0";
const POP_LABEL = "px-1.5 py-1 text-meta font-medium text-muted-foreground";
const POP_RULE = "-mx-1 my-1 h-px bg-border";

/** The branch being shown, and a popover to switch, with a filter (Enter picks the first match; Tab goes down the list). */
function BranchPicker() {
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const list = branchNames.filter((b) => b.toLowerCase().includes(q.trim().toLowerCase()));
  const choose = (b: string) => {
    setOpen(false);
    void switchBranch(b);
  };
  return (
    <Popover open={open} onOpenChange={(o) => (setOpen(o), o && setQ(""))}>
      <PopoverTrigger asChild>
        <Button variant="outline" size="sm" title="Switch branches" className="max-w-56">
          <GitBranch />
          <span className="truncate font-mono">{showMarks(branch)}</span>
          <ChevronDown className="text-muted-foreground" />
        </Button>
      </PopoverTrigger>
      <PopoverContent aria-label="Switch branches">
        <p className={POP_LABEL}>Switch branches</p>
        <div className="px-1 pb-1">
          <Input
            autoFocus
            aria-label="Find a branch"
            placeholder="Find a branch"
            spellCheck={false}
            value={q}
            className="h-control"
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && !composing(e) && !commitFirst(e) && list[0] && choose(list[0])}
          />
        </div>
        <div className="max-h-72 overflow-y-auto">
          {list.map((b) => (
            <button key={b} type="button" className={POP_ITEM} onClick={() => choose(b)}>
              {b === branch ? <Check /> : <span className="size-4 shrink-0" />}
              <span className="truncate font-mono">{showMarks(b)}</span>
              {b === defaultBranch && <span className={cn(BADGE, "ml-auto")}>default</span>}
            </button>
          ))}
          {!list.length && <p className={cn(NOTE, "px-2 py-1.5")}>No branch matches.</p>}
        </div>
        <div className={POP_RULE} />
        <button type="button" className={POP_ITEM} onClick={() => (setOpen(false), openView("branches"))}>
          View all branches
        </button>
      </PopoverContent>
    </Popover>
  );
}

/** The repository's name, then each folder of `p` as a link; `tail` (an input) after them. */
function Crumbs({ p, file, tail }: { p: string; file: boolean; tail?: ReactNode }) {
  const segs = p ? p.split("/") : [];
  const slash = <span className="text-muted-foreground/60">/</span>;
  return (
    <nav aria-label="Path" className="flex min-w-0 flex-wrap items-center gap-1 text-body">
      <button type="button" className={cn(LINK, "font-semibold text-brand")} onClick={() => openPath("", false)}>
        {showMarks(meta.name)}
      </button>
      {segs.map((s, i) => {
        const last = i === segs.length - 1 && !tail;
        return (
          <span key={i} className="contents">
            {slash}
            {last ? (
              <strong className={cn("font-semibold", file && "break-all")}>{showMarks(s)}</strong>
            ) : (
              <button type="button" className={cn(LINK, "text-brand")} onClick={() => openPath(segs.slice(0, i + 1).join("/"), false)}>
                {showMarks(s)}
              </button>
            )}
          </span>
        );
      })}
      {tail && (
        <>
          {slash}
          {tail}
        </>
      )}
    </nav>
  );
}

/** The newest commit on the branch, or the newest that changed `target`: who, what and when, and a way to the history. */
function LatestLine({ target, file = false }: { target: string; file?: boolean }) {
  const at = head;
  const [last, setLast] = useState<Commit>();
  const [count, setCount] = useState<Activity>();
  useEffect(() => {
    if (!at) return;
    if (!target) void repo.activity(at).then(setCount, () => {});
    void repo.log(branch, 1, target || undefined).then(([c]) => setLast(c), () => {});
  }, [at, target]);
  if (!at) return <span className="text-muted-foreground">No commits yet</span>;
  const history = (
    <Button variant="ghost" size="sm" className="ml-auto" title={target ? `Commits that changed ${showMarks(target)}` : "Every commit on this branch"} onClick={() => openHistory(target, file)}>
      <History />
      {target ? (
        "History"
      ) : count ? (
        <span>
          <strong>{`${count.commits.toLocaleString("en")}${count.more ? "+" : ""}`}</strong>
          {count.commits === 1 ? " Commit" : " Commits"}
        </span>
      ) : (
        "Commits"
      )}
    </Button>
  );
  if (!last) return history;
  const a = madeBy(last);
  return (
    <span className="flex min-w-0 flex-1 items-center gap-2">
      <Avatar name={a.name} email={a.email} />
      <span className="shrink-0 font-medium">{whoOf(a)}</span>
      <button type="button" className={cn(LINK, "min-w-0 truncate text-muted-foreground hover:text-foreground")} title={showMarks(last.commit.message.trim())} onClick={() => openCommit(last.oid)}>
        {summary(last)}
      </button>
      <Grow />
      <span className={cn(META, "shrink-0 max-sm:hidden")}>
        <button type="button" className={cn(LINK, SHA)} title="Open this commit" onClick={() => openCommit(last.oid)}>
          {last.oid.slice(0, 7)}
        </button>
        <Dot />
        <When ms={a.time} />
      </span>
      {history}
    </span>
  );
}

// --- Code: a folder

interface Row {
  name: string;
  path: string;
  folder: boolean;
  status?: Status;
}

/** A folder's rows: the committed tree with the changes laid over it, folders first. */
async function listing(dir: string): Promise<Row[]> {
  const rows = new Map<string, Row>();
  for (const e of (await committed(dir)).values()) {
    if (e.type !== "commit") rows.set(e.name, { name: e.name, path: e.path, folder: e.type === "tree" });
  }
  const prefix = dir ? `${dir}/` : "";
  for (const [p, data] of changes) {
    if (!p.startsWith(prefix)) continue;
    const rest = p.slice(prefix.length);
    const slash = rest.indexOf("/");
    if (slash >= 0) {
      const name = rest.slice(0, slash);
      if (!rows.has(name)) rows.set(name, { name, path: prefix + name, folder: true, status: "added" });
    } else {
      rows.set(rest, { name: rest, path: p, folder: false, status: data === null ? "deleted" : rows.has(rest) ? "modified" : "added" });
    }
  }
  return [...rows.values()].sort((a, b) => (a.folder === b.folder ? a.name.localeCompare(b.name) : a.folder ? -1 : 1));
}

function AddMenu({ dir }: { dir: string }) {
  if (!canWrite) return null;
  const into = dir ? ` into ${showMarks(dir)}/` : "";
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" size="sm" aria-label="Add file">
          <Plus />
          <span className="max-sm:hidden">Add file</span>
          <ChevronDown className="text-muted-foreground" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-auto min-w-52">
        <DropdownMenuItem onSelect={() => void go(() => (creating = dir))}>
          <FilePlus />
          Create new file
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => void imports.files(dir)}>
          <Upload />
          {`Upload files${into}`}
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => void imports.folder(dir)}>
          <FolderUp />
          {`Upload a folder${into}`}
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => void imports.zip(dir)}>
          <Download />
          {`Upload a .zip${into}`}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

const slugOf = (name: string) => name.replace(/[^\w.-]+/g, "-").replace(/^-+|-+$/g, "").toLowerCase() || "repository";
/** The file's address plus .git (the platform's; its name and folders percent-encoded). */
const cloneUrl = () => openWeb?.url;

/** `git clone <url>`, naming the folder when git would keep a name's %20s in it. */
function cloneCommand(url: string) {
  const last = url.slice(url.lastIndexOf("/") + 1).replace(/\.git$/, "");
  if (!last.includes("%")) return `git clone ${url}`;
  let name = last;
  try {
    name = decodeURIComponent(last);
  } catch {
    /* as it is */
  }
  return `git clone ${url} ${slugOf(name)}`;
}

/** Why there is no clone URL, when the repository is on the server. */
function noCloneUrl(): string {
  if (otherHost) return "Git reaches repositories in the Alto cloud by their address. This one is on another host, which has no addresses yet.";
  if (openWeb) return "It gets its address when its owner next opens Alto Home.";
  return "Not open to git from the web yet.";
}

function CloneMenu() {
  const url = cloneUrl();
  const [open, setOpen] = useState(false);
  const run = (fn: () => void) => () => (setOpen(false), fn());
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button size="sm" aria-label="Clone">
          <Code />
          <span className="max-sm:hidden">Clone</span>
          <ChevronDown className="opacity-70" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" aria-label="Clone with git" className="w-80">
        <p className={cn(POP_LABEL, "flex items-center gap-1.5")}>
          <Terminal className="size-4" />
          Clone with git
        </p>
        <div className="grid gap-1.5 px-1.5 pb-1.5">
          {url ? (
            <>
              <div className="flex gap-1">
                <Input readOnly value={url} aria-label="Clone address" spellCheck={false} className="h-control font-mono text-meta" onFocus={(e) => e.target.select()} />
                <IconButton icon={Copy} label="Copy the clone address" onClick={() => void copy(url, "clone address")} />
              </div>
              <p className={NOTE}>Git asks for a password: use a git access token.</p>
            </>
          ) : (
            <p className={NOTE}>{server ? noCloneUrl() : "This repository is only on this device."}</p>
          )}
        </div>
        {!otherHost && (
          <button type="button" className={POP_ITEM} onClick={run(() => openView("clone"))}>
            {server ? "Clone settings and tokens" : "Move it to the server to clone it"}
          </button>
        )}
        <div className={POP_RULE} />
        <button type="button" className={POP_ITEM} title="Every branch as a git bundle: git clone it anywhere" onClick={run(() => void downloadBundle())}>
          <Download />
          Download bundle
        </button>
      </PopoverContent>
    </Popover>
  );
}

/** Each file's and folder's last commit, filled in as they come. */
function useLastCommits(dir: string) {
  const at = head;
  const [last, setLast] = useState<Awaited<ReturnType<typeof repo.lastCommits>>>({});
  useEffect(() => {
    if (at) void repo.lastCommits(at, dir).then(setLast, () => {});
  }, [at, dir]);
  return last;
}

function Files({ dir, rows }: { dir: string; rows: Row[] }) {
  const last = useLastCommits(dir);
  const row = (name: ReactNode, open: () => void, msg: ReactNode, time: ReactNode, st?: Status) => (
    <li className={cn("grid min-h-row grid-cols-[minmax(0,14rem)_minmax(0,1fr)_auto] items-center gap-4 px-4 py-1.5 max-sm:grid-cols-[minmax(0,1fr)_auto]", ITEM_CLICK)} onClick={(e) => !(e.target as Element).closest("button") && open()}>
      {name}
      <span className={cn("min-w-0 truncate", NOTE, "max-sm:hidden")}>{msg}</span>
      <span className={cn(NOTE, "text-right", st && "sm:hidden")}>{time}</span>
    </li>
  );
  return (
    <ul aria-label={dir ? `Files in ${showMarks(dir)}` : "Files"} className={LIST}>
      {dir &&
        row(
          <span className="flex items-center gap-2.5">
            <Folder className="size-4 shrink-0 fill-brand/15 text-brand" />
            <button type="button" aria-label="Up to the parent folder" className={LINK} onClick={() => openPath(parentDir(dir), false)}>
              ..
            </button>
          </span>,
          () => openPath(parentDir(dir), false),
          "",
          "",
        )}
      <Rows
        of={rows}
        name={(r) => r.name}
        more={(button) => <li className="px-2 py-1.5">{button}</li>}
        row={(r) => {
          // A file may be named "constructor", which every object has.
          const info = r.status || !Object.hasOwn(last, r.name) ? undefined : last[r.name];
          const Icon = r.folder ? Folder : FileIcon;
          // A folder made by hand can have a file named "a/b" in one piece. Its path is that of b in the folder a: opened or deleted, that would be the one.
          const odd = r.name.includes("/");
          const open = () => !odd && openPath(r.path, !r.folder);
          return row(
            <span className="flex min-w-0 items-center gap-2.5">
              <Icon className={cn("size-4 shrink-0", r.folder ? "fill-brand/15 text-brand" : "text-muted-foreground")} />
              <button type="button" title={odd ? "Forge can't open a file with this name" : showMarks(r.path)} className={cn(LINK, "truncate", r.status && STATUS_TEXT[r.status], r.status === "deleted" && "line-through")} disabled={odd} onClick={open}>
                {showMarks(r.name)}
              </button>
            </span>,
            open,
            r.status ? (
              <>
                <StatusWord status={r.status} />, not committed
              </>
            ) : info ? (
              <button type="button" title={showMarks(info.subject)} className={cn(LINK, "hover:text-foreground")} onClick={() => openCommit(info.oid)}>
                {showMarks(info.subject) || "(no message)"}
              </button>
            ) : (
              ""
            ),
            info ? <When ms={info.time} /> : r.status ? <StatusWord status={r.status} /> : "",
            r.status,
          );
        }}
      />
    </ul>
  );
}

async function folderView(dir: string): Promise<ReactNode> {
  const rows = await listing(dir);
  const root = !dir;
  if (!rows.length && dir)
    return (
      <div className={PAGE}>
        <div className={TOOLBAR}>
          <BranchPicker />
          <Crumbs p={dir} file={false} />
        </div>
        <NotHere p={dir} />
      </div>
    );
  const readme = rows.find((r) => !r.folder && r.status !== "deleted" && README.test(r.name));
  const content = (
    <div className="grid min-w-0 content-start gap-4">
      <div className={TOOLBAR}>
        <BranchPicker />
        {root ? (
          <Button variant="ghost" size="sm" className="text-muted-foreground" onClick={() => openView("branches")}>
            <GitBranch />
            <span>
              <strong className="text-foreground">{branchNames.length}</strong>
              {branchNames.length === 1 ? " Branch" : " Branches"}
            </span>
          </Button>
        ) : (
          <Crumbs p={dir} file={false} />
        )}
        <Grow />
        <AddMenu dir={dir} />
        {root && <CloneMenu />}
      </div>
      <Box
        head={
          <Boundary of={head} instead={<span className={NOTE}>This couldn't be shown.</span>}>
            <LatestLine target={dir} />
          </Boundary>
        }
      >
        <Boundary of={rows}>
          <Files dir={dir} rows={rows} />
        </Boundary>
      </Box>
      {readme ? await readmeBox(readme.path).catch(() => <Box label="README" head={<span className="font-medium">README</span>}>{hint("This couldn't be read.")}</Box>) : root && canWrite && <AddReadme />}
    </div>
  );
  if (!root) return <div className={PAGE}>{content}</div>;
  return (
    <div className={PAGE}>
      <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_18rem]">
        {content}
        <Boundary of={head}>
          <About readmePath={readme?.path} />
        </Boundary>
      </div>
    </div>
  );
}

const NotHere = ({ p }: { p: string }) => (
  <Empty>
    <p>{showMarks(`There is no ${p} on ${branch}.`)}</p>
    <Button variant="link" onClick={() => openPath("", false)}>
      Go to the top of the repository
    </Button>
  </Empty>
);

/** A file's bytes: the change waiting for a commit, else the commit's. */
async function bytesOf(p: string): Promise<Uint8Array | null | undefined> {
  if (changes.has(p)) return changes.get(p);
  return head ? repo.read(head, p) : undefined;
}

function markdownHooks(dir: string) {
  return {
    dir,
    open: (p: string, section?: string) => void openLinked(p, section),
    async image(p: string) {
      const data = imageType(p) ? await bytesOf(p).catch(() => undefined) : undefined;
      return data ? imageUrl(p, data) : undefined;
    },
  };
}

/** A text file as it is written, wrapped; `soon`, while it is being read as a page. */
const Plain = ({ text, soon }: { text: string; soon?: boolean }) => <pre className={cn(soon && "shown-late", "px-6 py-5 font-mono text-meta [overflow-wrap:anywhere] whitespace-pre-wrap")}>{showMarks(text)}</pre>;

const TOO_LARGE = "This file is too much to show as a page. This is its text.";
const readMarkdown = () => new Worker(new URL("./markdown-worker.ts", import.meta.url), { type: "module" });

/** A Markdown file, in alto-ui's prose (markdown.ts sanitizes it, with its links and images); its text while a long one is read, and, with why, where it can't be a page. */
function Markdown({ text, p }: { text: string; p: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const [why, setWhy] = useState<string>();
  const [reading, setReading] = useState(false);
  const look = useMemo(() => unkerned(withoutPictures(text).text), [text]);
  /** Another number each time it is drawn. */
  const [drawn, setDrawn] = useState(0);
  useEffect(() => {
    const doc = ref.current;
    if (!doc) return;
    const show = (make: () => string | undefined) => {
      setReading(false);
      try {
        const html = make();
        if (html === undefined) throw new TooMuch();
        doc.replaceChildren(pageOf(html, markdownHooks(parentDir(p))));
        setWhy(undefined);
        setDrawn((n) => n + 1);
      } catch (e) {
        doc.replaceChildren();
        setWhy(e instanceof TooMuch ? TOO_LARGE : "This file couldn't be shown as a page. This is its text.");
      }
    };
    if (tooMuch(text)) return show(() => undefined);
    const { text: words, back } = withoutPictures(text);
    if (isQuick(words)) return show(() => back(htmlOf(words)));
    doc.replaceChildren();
    setWhy(undefined);
    setReading(true);
    return within<string>(readMarkdown, words, (html) => show(() => (html === undefined ? undefined : back(html))));
  }, [text, p]);
  // Once it is on the page, and its text no longer above it.
  useEffect(() => {
    const linked = linkedSection;
    if (!drawn || !ref.current || !linked || (linked.path !== p && linked.path !== parentDir(p))) return;
    linkedSection = undefined;
    scrollToSection(ref.current, linked.section);
  }, [drawn]);
  return (
    <>
      {hasMarks(text) && <Marks>{why === undefined ? "This has hidden characters that change the order it reads in. In its code they are shown as [U+202E] and the like." : MARKS_NOTE}</Marks>}
      {why !== undefined && (
        <>
          <p className={cn(NOTE, "border-b border-foreground/[0.06] px-6 py-2 max-sm:px-4")}>{why}</p>
          <Plain text={text} />
        </>
      )}
      {reading && <Plain text={text} soon />}
      <div ref={ref} hidden={reading || why !== undefined} className={cn("markdown prose max-w-none px-6 pt-5 pb-7 max-sm:px-4", look)} />
    </>
  );
}

async function readmeBox(p: string): Promise<ReactNode> {
  const data = await bytesOf(p);
  const text = data ? asText(data) : undefined;
  if (text === undefined) return null;
  return (
    <Box
      label="README"
      head={
        <>
          <span className="flex items-center gap-2 font-medium">
            <BookOpen className="size-4" />
            README
          </span>
          <Grow />
          {canWrite && <IconButton icon={Pencil} label={showMarks(`Edit ${baseName(p)}`)} onClick={() => void go(() => ((path = p), (isFile = true), (editing = true)))} />}
        </>
      }
    >
      {data!.length > SHOW_MAX ? (
        hint("Too large to show here.")
      ) : isMarkdown(p) ? (
        <Boundary of={text}>
          <Markdown text={text} p={p} />
        </Boundary>
      ) : (
        <>
          {hasMarks(text) && <Marks />}
          <Plain text={text} />
        </>
      )}
    </Box>
  );
}

async function startWithReadme() {
  put("README.md", enc(`# ${meta.name}\n`), await oidAt("README.md"));
  draftSoon();
  void go(() => {
    path = "README.md";
    isFile = true;
    editing = true;
  });
}

const AddReadme = () => (
  <Box className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5 text-muted-foreground">
    <p>Add a README to say what this repository is for and how to use it.</p>
    <Button variant="outline" size="sm" onClick={() => void startWithReadme()}>
      Add a README
    </Button>
  </Box>
);

// --- Code: About, beside the root

function About({ readmePath }: { readmePath?: string }) {
  const at = head;
  const [desc, setDesc] = useState<string>();
  const [editingDesc, setEditingDesc] = useState(editingDescription);
  const [activity, setActivity] = useState<Activity | null>();
  const [langs, setLangs] = useState<LanguageBytes[] | null>();
  useEffect(() => {
    void repo.description().then(setDesc, () => setDesc(""));
    if (!at) return;
    void repo.activity(at).then(setActivity, () => setActivity(null));
    void repo.languages(at).then(setLangs, () => setLangs(null));
  }, [at]);
  const edit = (on: boolean) => ((editingDescription = on), setEditingDesc(on));
  const save = async (text: string) => {
    try {
      await repo.setDescription(text);
      editingDescription = false;
      await render();
    } catch (e) {
      fail(e);
    }
  };
  const counting = (got: unknown, ready: ReactNode) => (!at ? <p className={NOTE}>Counted from the first commit.</p> : got === null ? <p className={NOTE}>Couldn't count them.</p> : got === undefined ? <p className={NOTE}>Counting…</p> : ready);
  const fact = "flex items-center gap-2 text-muted-foreground [&_svg]:size-4";
  const people = activity?.contributors ?? [];
  return (
    <aside aria-label="About" className="grid content-start gap-6 lg:border-l lg:border-foreground/[0.06] lg:pl-8">
      <section className="grid gap-3">
        <div className="flex items-center justify-between">
          <h2 className="text-title">About</h2>
          {canWrite && <IconButton icon={Pencil} label="Edit the description" onClick={() => edit(true)} />}
        </div>
        {editingDesc ? (
          <form
            className="grid gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              void save((e.currentTarget.elements.namedItem("description") as HTMLTextAreaElement).value);
            }}
          >
            <Textarea
              autoFocus
              name="description"
              aria-label="Description"
              maxLength={350}
              rows={3}
              placeholder="What this repository is"
              defaultValue={desc}
              onKeyDown={(e) => {
                if (composing(e)) return;
                if (e.key === "Enter" && !e.shiftKey && !commitFirst(e)) {
                  e.preventDefault();
                  e.currentTarget.form?.requestSubmit();
                } else if (escapes(e)) void go(() => (editingDescription = false));
              }}
            />
            <span className="flex justify-end gap-1.5">
              <Button type="button" variant="ghost" size="sm" onClick={() => void go(() => (editingDescription = false))}>
                Cancel
              </Button>
              <Button type="submit" size="sm">
                Save
              </Button>
            </span>
          </form>
        ) : (
          <p className="text-message">{(desc && showMarks(desc)) || <span className="text-muted-foreground">{desc === undefined ? "" : canWrite ? "No description yet." : "No description."}</span>}</p>
        )}
        <ul className="grid gap-1.5">
          {readmePath && (
            <li>
              <button type="button" className={cn(fact, "hover:text-foreground")} onClick={() => document.querySelector("[aria-label=README]")?.scrollIntoView({ block: "start" })}>
                <BookOpen />
                Readme
              </button>
            </li>
          )}
          <li>
            <button type="button" className={cn(fact, "hover:text-foreground")} onClick={() => openHistory()}>
              <History />
              {activity ? `${activity.commits.toLocaleString("en")}${activity.more ? "+" : ""} ${activity.commits === 1 ? "commit" : "commits"}` : "Commits"}
            </button>
          </li>
          <li>
            <button type="button" className={cn(fact, "hover:text-foreground")} onClick={() => openView("branches")}>
              <GitBranch />
              {plural(branchNames.length, "branch", "branches")}
            </button>
          </li>
          <li>
            <button type="button" className={cn(fact, "hover:text-foreground")} onClick={() => openView("insights")}>
              <Users />
              {activity ? plural(people.length, "contributor") : "Contributors"}
            </button>
          </li>
          <li className={fact}>
            {server ? <Cloud /> : <Laptop />}
            {server ? (cloneUrl() ? "On the server: git clones and pushes it" : "On the server") : "On this device only"}
          </li>
        </ul>
      </section>
      <section className="grid gap-3 border-t border-foreground/[0.06] pt-5">
        <h2 className="text-title">Languages</h2>
        <Boundary of={langs}>{counting(langs, langs && <LanguageBar langs={langs} />)}</Boundary>
      </section>
      <section className="grid gap-3 border-t border-foreground/[0.06] pt-5">
        <h2 className="flex items-center gap-2 text-title">
          Contributors
          {activity && <span className={BADGE}>{people.length}</span>}
        </h2>
        {counting(
          activity,
          activity && (
            <>
              <ContributorsList people={people} total={activity.commits} limit={8} />
              {people.length > 8 && (
                <Button variant="link" size="sm" className="justify-self-start px-0" onClick={() => openView("insights")}>
                  {`and ${people.length - 8} more`}
                </Button>
              )}
            </>
          ),
        )}
      </section>
    </aside>
  );
}

// --- Code: a file

const codeLines = (text: string) => (text.endsWith("\n") ? text.slice(0, -1) : text).split("\n");

function CodeBlock({ text: written, html }: { text: string; html?: string }) {
  const text = showMarks(written);
  const lines = codeLines(text);
  return (
    <div className="flex overflow-x-auto font-mono text-meta leading-5">
      <pre aria-hidden className="sticky left-0 shrink-0 bg-background py-3 pr-3 pl-4 text-right text-muted-foreground/70 select-none dark:bg-[color-mix(in_oklch,var(--background),var(--foreground)_2%)]">
        {lines.map((_, i) => i + 1).join("\n")}
      </pre>
      {html !== undefined ? <pre className="flex-1 py-3 pr-4" dangerouslySetInnerHTML={{ __html: `<code>${showMarks(html)}</code>` }} /> : <pre className="flex-1 py-3 pr-4"><code>{text}</code></pre>}
    </div>
  );
}

/** A text box for a file: ⌘S keeps it, Tab types a tab. */
function Editor({
  text,
  label,
  placeholder,
  onDone,
  onInput,
  autoFocus = true,
  ref,
}: {
  text: string;
  label: string;
  placeholder?: string;
  onDone: (text: string) => Promise<void>;
  onInput?: (text: string) => void;
  autoFocus?: boolean;
  ref?: React.Ref<HTMLTextAreaElement>;
}) {
  return (
    <Textarea
      ref={ref}
      autoFocus={autoFocus}
      defaultValue={text}
      onInput={onInput && ((e) => onInput(e.currentTarget.value))}
      spellCheck={false}
      aria-label={label}
      placeholder={placeholder}
      className="field-sizing-fixed min-h-[60vh] resize-y rounded-none border-0 px-4 py-3 font-mono text-meta leading-5 focus-visible:ring-0 dark:bg-transparent"
      onKeyDown={(e) => {
        const area = e.currentTarget;
        if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
          e.preventDefault();
          void onDone(area.value);
        } else if (e.key === "Tab" && !e.shiftKey) {
          e.preventDefault();
          // As typed, so Undo takes it back; setRangeText where the browser has no insertText.
          if (!document.execCommand("insertText", false, "\t")) area.setRangeText("\t", area.selectionStart, area.selectionEnd, "end");
        }
      }}
    />
  );
}

async function fileView(p: string): Promise<ReactNode> {
  const st = await statusOf(p);
  const data = await bytesOf(p);
  return (
    <div className={PAGE}>
      <div className={TOOLBAR}>
        <BranchPicker />
        <Crumbs p={p} file />
        <IconButton icon={Copy} label="Copy the path" onClick={() => void copy(p, "path")} />
      </div>
      {data === undefined ? (
        <NotHere p={p} />
      ) : (
        <>
          {st !== "added" && (
            <Box
              head={
                <Boundary of={head} instead={<span className={NOTE}>This couldn't be shown.</span>}>
                  <LatestLine target={p} file />
                </Boundary>
              }
            />
          )}
          {await fileBox(p, data, st)}
        </>
      )}
    </div>
  );
}

/** The files being edited and their text, kept for the person alone (alto-ui/own-kept) until Done or Cancel: a repository's together, the last one typed in first. */
try {
  // Before Dec 28, 2026 the author was kept for whoever came next.
  localStorage.removeItem(AUTHOR_KEY);
} catch {
  // Storage blocked: none was kept.
}
const own: Own = ownKept({
  left() {
    if (!started) return;
    edits++;
    if (!local) {
      // Kept for them, and gone from the page.
      void saveStaged().catch(() => {});
      era++;
      clearTimeout(thereTimer);
      there = "saved";
      whose = undefined;
      kept = { at: nothing() };
      // Nor a page that says what they staged.
      if (changes.has(path)) {
        path = "";
        isFile = false;
        page = { place: "", node: null };
      }
      creating = undefined;
      changes = new Map();
      bases = new Map();
      message = "";
      someones = undefined;
      asked = [];
    }
    // At once: until the page is made again, a key could still go into theirs.
    if (editing) page = { place: "", node: null };
    editing = false;
    redraw();
    void render();
  },
  // One left open before: its editor again, unless they have gone to another file.
  known(before, now) {
    // The commit bar knows its author, and the changes are theirs.
    if (started) void followStaged().then(render, fail);
    if (now.has(editKey())) return own.keep(editKey(), [...listOf(now.get(editKey()) as KeptEdits), ...listOf(before<KeptEdits>(editKey()))]);
    if (started) void reopen().then((there) => (there ? render() : undefined));
  },
});
type KeptEdit = { branch: string; path: string; was: string; text: string };
const editKey = () => `codestorage:edit:${id}`;
/** One alone is from before there were several (Dec 28, 2026). None is left after January 28, 2027 (alto-ui/kept KEEP_DAYS). */
type KeptEdits = KeptEdit | KeptEdit[];
const listOf = (kept: KeptEdits | undefined) => [kept ?? []].flat();
const isOf = (on: string, p: string) => (k: KeptEdit) => k.branch === on && k.path === p;
const changeEdits = (to: (all: KeptEdit[]) => KeptEdit[]) =>
  own.change<KeptEdits>(editKey(), (kept) => {
    const all = to(listOf(kept));
    return all.length ? all : undefined;
  });
const keptEdit = (p: string) => listOf(own.kept<KeptEdits>(editKey())).find(isOf(branch, p));
/** Of the file `p` on the branch `on`; none: it is done with. */
const keepEdit = (on: string, p: string, edit?: Omit<KeptEdit, "branch" | "path">) =>
  changeEdits((all) => {
    const was = all.find(isOf(on, p));
    return [...(edit ? [{ branch: on, path: p, ...edit }] : []), ...all.filter((k) => k !== was)];
  });
/** Goes to the file last typed in, unless they have gone to another one. An edit of a file that isn't there now waits for it. */
async function reopen(): Promise<boolean> {
  const at = path;
  for (const left of listOf(own.kept<KeptEdits>(editKey()))) {
    if (left.branch !== branch || (path && left.path !== path)) continue;
    const data = await bytesOf(left.path).catch(() => undefined);
    if (path !== at) return false;
    if (!data) continue;
    path = left.path;
    isFile = true;
    return true;
  }
  return false;
}

/**
 * The file's text each open editor began from (a kept edit's `was`, else the text it opened with): another window's
 * draft can change the file under an editor whose text stays as it was.
 */
const began = new WeakMap<HTMLTextAreaElement, { path: string; text: string }>();

const Editing = ({ children }: { children: ReactNode }) => <span className="flex items-center gap-2 text-muted-foreground [&_svg]:size-4">{children}</span>;

async function fileBox(p: string, data: Uint8Array | null, st: Status | undefined): Promise<ReactNode> {
  if (data === null)
    return (
      <Box
        label={showMarks(p)}
        head={
          <>
            <span className={cn(BADGE, STATUS_BADGE.deleted)}>deleted</span>
            <Grow />
            <Button variant="outline" size="sm" onClick={() => void undo(p)}>
              Restore
            </Button>
          </>
        }
      >
        <p className={cn(BOX_BODY, "text-muted-foreground")}>Deleted in your changes. Commit to delete it, or restore it.</p>
      </Box>
    );
  const text = asText(data);
  /** The branch this editor is of: another may be picked while it is still there. */
  const on = branch;
  // An edit left open when Alto put the tab to sleep (or the page went): its editor again, with what was typed.
  const left = keptEdit(p);
  if (text !== undefined && left && canWrite) editing = true;
  if (text !== undefined && editing) {
    let area: HTMLTextAreaElement | null = null;
    const from = () => (area && began.get(area)?.path === p ? began.get(area)!.text : text.replace(/\r\n?/g, "\n"));
    const done = async (value: string) => {
      // Back at the text it began from (a text box reads CRLF as LF): nothing to stage, and a save still finishing
      // stages nothing either, as with Cancel; a draft another window kept meanwhile stands. A later edit came first: it stands.
      if (value === from()) edits++;
      else {
        // Theirs from another window or device, come in while this was typed: it stays, beside this one.
        const other = changes.get(p);
        const its = other && new TextDecoder().decode(other).replace(/\r\n?/g, "\n");
        if (other && its !== from() && its !== value) put(beside(p, "other device", changes), other, null);
        if (!(await stageText(p, value, data))) return;
      }
      keepEdit(on, p);
      editing = false;
      await render();
    };
    return (
      <Box
        label={showMarks(p)}
        head={
          <>
            <Editing>
              <Pencil />
              <span>
                Editing <strong className="text-foreground">{showMarks(baseName(p))}</strong>
              </span>
            </Editing>
            <Grow />
            {left && left.was !== text.replace(/\r\n?/g, "\n") && <span className={NOTE}>The file changed since you began this edit.</span>}
            <Button variant="ghost" size="sm" onClick={() => (edits++, keepEdit(on, p), (editing = false), void render())}>
              Cancel
            </Button>
            <Button size="sm" title="Keep this edit with your changes (Ctrl/Cmd+S)" onClick={() => void done(area?.value ?? text).catch(fail)}>
              Done
            </Button>
          </>
        }
      >
        {hasMarks(left?.text ?? text) && <Marks>{"This has hidden characters that change the order it reads in. They can't be shown while you edit it."}</Marks>}
        <Editor
          ref={(e) => {
            area = e;
            if (e && began.get(e)?.path !== p) began.set(e, { path: p, text: left?.was ?? text.replace(/\r\n?/g, "\n") });
          }}
          text={left?.text ?? text}
          label={showMarks(`Edit ${p}`)}
          onDone={(value) => done(value).catch(fail)}
          onInput={(value) => keepEdit(on, p, { was: from(), text: value })}
        />
      </Box>
    );
  }
  const show = text !== undefined && data.length <= SHOW_MAX;
  const md = show && isMarkdown(p) && !!text;
  const lines = text ? codeLines(text) : [];
  const loc = lines.filter((l) => l.trim()).length;
  const remove = async () => {
    await stage(p, null);
    if (st === "added") return openPath(parentDir(p), false);
    await render();
  };
  let body: ReactNode;
  if (show && !text) body = <p className={cn(BOX_BODY, "text-muted-foreground")}>This file is empty.</p>;
  else if (md && !source) body = <Markdown text={text!} p={p} />;
  else if (show && raw) body = <pre className="overflow-x-auto px-4 py-3 font-mono text-meta leading-5">{showMarks(text!)}</pre>;
  else if (show) {
    const html = data.length <= HIGHLIGHT_MAX ? await highlight(text!, p).catch(() => undefined) : undefined;
    body = <CodeBlock text={text!} html={html} />;
  } else if (imageType(p)) {
    const url = imageUrl(p, data)!;
    body = (
      <div className="grid place-items-center bg-[repeating-conic-gradient(var(--muted)_0_25%,transparent_0_50%)] bg-[length:16px_16px] p-6">
        <img className="max-h-[70vh] max-w-full" src={url} alt={showMarks(p)} onLoad={() => URL.revokeObjectURL(url)} onError={() => URL.revokeObjectURL(url)} />
      </div>
    );
  } else body = <p className={cn(BOX_BODY, "text-muted-foreground")}>{text === undefined ? "A binary file." : "Too large to show here."}</p>;
  return (
    <Box
      label={showMarks(p)}
      head={
        <>
          {md && (
            <span role="group" aria-label="Show as" className={SEGMENTS}>
              {(
                [
                  ["Preview", false],
                  ["Code", true],
                ] as const
              ).map(([label, on]) => (
                <button key={label} type="button" aria-pressed={source === on} className={cn(SEGMENT, source === on && SEGMENT_ON)} onClick={() => ((source = on), void render())}>
                  {label}
                </button>
              ))}
            </span>
          )}
          <span className={META}>
            {show && (
              <>
                {`${plural(lines.length, "line")} (${loc.toLocaleString("en")} loc)`}
                <Dot />
              </>
            )}
            {formatSize(data.length)}
          </span>
          {st && <span className={cn(BADGE, STATUS_BADGE[st])}>{st}</span>}
          <Grow />
          <span className="flex items-center gap-0.5">
            {show && (!md || source) && (
              <Button variant="ghost" size="sm" aria-pressed={raw} title="Show it as plain text" className="aria-pressed:bg-muted" onClick={() => ((raw = !raw), void render())}>
                Raw
              </Button>
            )}
            {show && <IconButton icon={Copy} label="Copy the file" onClick={() => void copy(text!, "file")} />}
            <IconButton icon={Download} label="Download" onClick={() => download(baseName(p), data)} />
            {canWrite && show && <IconButton icon={Pencil} label="Edit this file" onClick={() => ((editing = true), void render())} />}
            {canWrite && <IconButton icon={Trash2} label="Delete this file" className="hover:text-destructive" onClick={() => void remove().catch(fail)} />}
          </span>
        </>
      }
    >
      {show && hasMarks(text!) && (!md || source) && <Marks />}
      <Boundary of={body}>{body}</Boundary>
    </Box>
  );
}

function NewFile({ dir }: { dir: string }) {
  const name = useRef<HTMLInputElement>(null);
  const area = useRef<HTMLTextAreaElement>(null);
  const create = async (text: string) => {
    // The folder keeps its name, which may be one cleanPath would change (`a\b`).
    const typed = cleanPath(name.current!.value);
    const p = typed && dir ? `${dir}/${typed}` : typed;
    if (!p) {
      name.current!.focus();
      return say("Name the file (no .. or .git in the path).");
    }
    // Anything committed there counts, a folder or a submodule (not shown) as much as a file.
    if ((changes.has(p) && changes.get(p) !== null) || (await committed(parentDir(p))).has(baseName(p))) return say(`${p} is there already.`);
    put(p, enc(text), null);
    draftSoon();
    await go(() => {
      creating = undefined;
      path = p;
      isFile = true;
    });
  };
  return (
    <div className={PAGE}>
      <div className={TOOLBAR}>
        <Crumbs
          p={dir}
          file={false}
          tail={
            <Input
              ref={name}
              autoFocus
              aria-label="New file name"
              placeholder="Name your file…"
              spellCheck={false}
              className="h-control w-64 font-mono text-meta"
              onKeyDown={(e) => {
                if (e.key === "Enter" && !composing(e) && !commitFirst(e)) {
                  e.preventDefault();
                  area.current?.focus();
                }
              }}
            />
          }
        />
      </div>
      <Box
        label="New file"
        head={
          <>
            <Editing>
              <FileIcon />
              {`New file${dir ? ` in ${showMarks(dir)}/` : ""}`}
            </Editing>
            <Grow />
            <Button variant="ghost" size="sm" onClick={() => void go(() => (creating = undefined))}>
              Cancel
            </Button>
            <Button size="sm" title="Keep it with your changes (Ctrl/Cmd+S)" onClick={() => void create(area.current?.value ?? "").catch(fail)}>
              Done
            </Button>
          </>
        }
      >
        <Editor ref={area} autoFocus={false} text="" label="New file contents" placeholder="What goes in it" onDone={(text) => create(text).catch(fail)} />
      </Box>
    </div>
  );
}

/** A branch as a word of a shell's line: git allows `;`, `$` and a quote in its name, and one that begins with a dash would be an option. */
const shellWord = (name: string) => {
  const ref = name.startsWith("-") ? `refs/heads/${name}` : name;
  return /^[\w./-]+$/.test(ref) ? ref : `'${ref.replaceAll("'", "'\\''")}'`;
};

function Start() {
  const [empty, setEmpty] = useState(false);
  useEffect(() => void repo.branches().then((b) => setEmpty(b.length === 0)), []);
  const url = cloneUrl();
  return (
    <section className="mx-auto grid w-full max-w-2xl content-start gap-4 px-gutter pt-12 pb-10">
      <h2 className={PAGE_TITLE}>{showMarks(`${meta.name} is empty`)}</h2>
      <p className="text-muted-foreground">{head === undefined && branch !== DEFAULT_BRANCH ? showMarks(`${branch} has no commits yet.`) : "Start it with files. They're ready to commit once you add them."}</p>
      {canWrite && (
        <div className="flex flex-wrap gap-2">
          <Button onClick={() => void startWithReadme()}>Start with a README</Button>
          <Button variant="outline" onClick={() => void imports.zip()}>
            Import a .zip
          </Button>
          <Button variant="outline" onClick={() => void imports.folder()}>
            Import a folder
          </Button>
          {empty && (
            <Button variant="outline" onClick={() => void imports.bundle()}>
              Import a git bundle
            </Button>
          )}
        </div>
      )}
      <p className={NOTE}>
        A bundle keeps every branch and commit. Make one from a clone with <code className="inline-code">git bundle create repo.bundle --all</code>.
      </p>
      {url && (
        <Box head={<strong className="font-medium">Or push a repository you have</strong>}>
          <pre className="overflow-x-auto px-4 pt-3 font-mono text-meta">{showMarks(`git remote add origin ${url}\ngit push -u origin ${shellWord(branch)}`)}</pre>
          <p className={cn(NOTE, "px-4 pt-2 pb-3")}>Git asks for a password: use a git access token from Clone.</p>
        </Box>
      )}
    </section>
  );
}

async function codeView(): Promise<ReactNode> {
  if (!head && !changes.size && creating === undefined) return <Start />;
  if (creating !== undefined) return <NewFile dir={creating} />;
  return isFile ? fileView(path) : folderView(path);
}

// --- Commits

/** Five squares, green for added lines and red for deleted, as a quick read of how big a change is. */
function DiffBlocks({ add, del }: { add: number; del: number }) {
  const total = add + del;
  const green = total ? Math.round((add / total) * 5) : 0;
  const red = total ? Math.min(5 - green, Math.max(del ? 1 : 0, Math.round((del / total) * 5))) : 0;
  return (
    <span aria-hidden className="flex gap-px">
      {Array.from({ length: 5 }, (_, i) => (
        <span key={i} className={cn("size-2 rounded-[2px]", i < green ? "bg-emerald-500" : i < green + red ? "bg-red-500" : "bg-foreground/[0.1]")} />
      ))}
    </span>
  );
}

const hint = (t: string) => <p className={cn(BOX_BODY, "text-muted-foreground")}>{t}</p>;

/**
 * A changed file's box: its lines added and removed (changesIn counts them), or what it is when it has no lines (binary,
 * a submodule), and its diff, made once it's open.
 */
function FileBox({ f, oid, startOpen }: { f: FileChange; oid: string; startOpen: boolean }) {
  const [open, setOpen] = useState(startOpen);
  const lineless = f.binary ? "binary" : isSubmodule(f) ? "submodule" : undefined;
  return (
    <details open={open} onToggle={(e) => setOpen(e.currentTarget.open)} className={cn(BOX, "group")}>
      <summary className={cn(BOX_HEAD, "cursor-pointer list-none [&::-webkit-details-marker]:hidden group-not-open:border-b-0")}>
        <ChevronRight className="size-3.5 text-muted-foreground transition-transform group-open:rotate-90" />
        {lineless ? (
          <span className="font-mono text-meta text-muted-foreground">{lineless}</span>
        ) : (
          f.add !== undefined &&
          f.del !== undefined && (
            <>
              <LineCounts add={f.add} del={f.del} className="font-mono text-meta" />
              <DiffBlocks add={f.add} del={f.del} />
            </>
          )
        )}
        <span className="min-w-0 flex-1 truncate font-mono text-meta font-medium">{showMarks(f.path)}</span>
        <Mark st={f.status} />
      </summary>
      {open && (
        <Boundary of={f}>
          <FileDiff f={f} oid={oid} />
        </Boundary>
      )}
    </details>
  );
}

/** An open box's diff: read, made and drawn once it opens, in a task of its own, again if it's closed and opened. */
function FileDiff({ f, oid }: { f: FileChange; oid: string }) {
  const [body, setBody] = useState<ReactNode>();
  useEffect(() => {
    let live = true;
    // Drawn as soon as it's made (flushSync), not with every other box's diff made before React's next render.
    fileDiff(f, (blob) => repo.readBlob(blob, oid)).then(
      (d) => live && flushSync(() => setBody(typeof d === "string" ? hint(d) : <DiffRows lines={d} />)),
      (e: unknown) => live && setBody(hint(`This file couldn't be read: ${e instanceof Error ? e.message : String(e)}`)),
    );
    return () => {
      live = false;
    };
    // The change's own fields: a page made again (render()) brings the same change as a new object.
  }, [f.path, f.before, f.after, f.status, oid]);
  return body ?? hint("Loading…");
}

/** Who made a commit, and when. */
function By({ c }: { c: Commit }) {
  const a = madeBy(c);
  return (
    <>
      <Avatar name={a.name} email={a.email} />
      <span className="font-medium text-foreground" title={showMarks(a.email)}>
        {whoOf(a)}
      </span>
      <span>
        committed <When ms={a.time} />
      </span>
    </>
  );
}

async function commitView(oid: string): Promise<ReactNode> {
  const c = await repo.readCommit(oid);
  const files = await repo.changesIn(oid);
  const open = openAtFirst(files);
  const [subject, ...rest] = c.commit.message.trim().split("\n");
  const body = rest.join("\n").trim();
  const parents = c.commit.parent;
  return (
    <section aria-label="Commit" className={PAGE}>
      <div className={TOOLBAR}>
        <Button variant="ghost" size="sm" className="-ml-2 text-muted-foreground" onClick={() => void go(() => (shownCommit = undefined))}>
          <ChevronLeft />
          Commits
        </Button>
      </div>
      <Box>
        <div className="grid gap-2 px-4 py-4">
          <h2 className="text-title [overflow-wrap:anywhere]">{showMarks(subject!) || "(no message)"}</h2>
          {body && <pre className="font-sans text-body [overflow-wrap:anywhere] whitespace-pre-wrap text-muted-foreground">{showMarks(body)}</pre>}
        </div>
        <div className={cn(META, "border-t border-foreground/[0.06] bg-foreground/[0.02] px-4 py-2.5")}>
          <Boundary of={c} instead={<span>Its author couldn't be shown.</span>}>
            <By c={c} />
          </Boundary>
          <Grow />
          <span className="flex items-center gap-1">
            {parents.length ? `${plural(parents.length, "parent")} ` : "No parent"}
            {parents.map((p) => (
              <button key={p} type="button" className={cn(LINK, SHA, "text-foreground")} onClick={() => openCommit(p)}>
                {p.slice(0, 7)}
              </button>
            ))}
          </span>
          <span className="flex items-center gap-1">
            commit <code className={cn(SHA, "text-foreground max-sm:break-all")}>{oid}</code>
            <IconButton icon={Copy} label="Copy the full commit id" onClick={() => void copy(oid, "commit id")} />
          </span>
        </div>
      </Box>
      <p className="text-muted-foreground">
        {"Showing "}
        <strong className="text-foreground">{plural(files.length, "changed file")}</strong>
        {/* Totals that leave a file out would be wrong, so a commit with one not counted says so instead. */}
        {files.some((f) => f.add === undefined || f.del === undefined) ? (
          ". Not every file's lines could be counted."
        ) : (
          <>
            {" with "}
            <strong className="text-foreground">{plural(files.reduce((n, f) => n + (f.add ?? 0), 0), "addition")}</strong>
            {" and "}
            <strong className="text-foreground">{plural(files.reduce((n, f) => n + (f.del ?? 0), 0), "deletion")}</strong>.
          </>
        )}
      </p>
      <Rows key={oid} of={files} name={(f) => f.path} more={(button) => <div>{button}</div>} row={(f) => <FileBox f={f} oid={oid} startOpen={open.has(f.path)} />} />
    </section>
  );
}

function CommitRow({ c }: { c: Commit }) {
  const a = madeBy(c);
  const body = c.commit.message.trim().split("\n").slice(1).join("\n").trim();
  return (
    <li className={cn(ITEM, ITEM_CLICK)} onClick={(e) => !(e.target as Element).closest("button") && openCommit(c.oid)}>
      <span className="grid min-w-0 flex-1 gap-1">
        <span className="flex min-w-0 items-center gap-1.5">
          <button type="button" className={cn(LINK, "truncate font-medium")} title={showMarks(body) || summary(c)} onClick={() => openCommit(c.oid)}>
            {summary(c)}
          </button>
          {body && (
            <span title={showMarks(body)} className={cn(BADGE, "px-1.5")}>
              …
            </span>
          )}
        </span>
        <span className={META}>
          <Avatar name={a.name} email={a.email} size={16} />
          <strong className="font-medium text-foreground">{whoOf(a)}</strong> committed <When ms={a.time} />
        </span>
      </span>
      <span className="flex items-center gap-0.5">
        <Button variant="outline" size="sm" className={SHA} title="Open this commit" onClick={() => openCommit(c.oid)}>
          {c.oid.slice(0, 7)}
        </Button>
        <IconButton icon={Copy} label="Copy the full commit id" onClick={() => void copy(c.oid, "commit id")} />
      </span>
    </li>
  );
}

async function historyView(): Promise<ReactNode> {
  if (shownCommit) return commitView(shownCommit);
  const log = await repo.log(branch, 300, historyPath);
  const top = (
    <div className={TOOLBAR}>
      <BranchPicker />
      {historyPath ? (
        <span className="flex min-w-0 flex-wrap items-center gap-2">
          <span className="text-muted-foreground">History for</span>
          <Crumbs p={historyPath} file={historyIsFile} />
          <IconButton icon={X} label="Show every commit" onClick={() => openHistory()} />
        </span>
      ) : (
        <h2 className={PAGE_TITLE}>Commits</h2>
      )}
    </div>
  );
  if (!log.length)
    return (
      <div className={PAGE}>
        {top}
        <Empty>
          <p>{historyPath ? showMarks(`No commits on ${branch} changed ${historyPath}.`) : showMarks(`No commits on ${branch} yet.`)}</p>
        </Empty>
      </div>
    );
  const days: { day: string; commits: Commit[] }[] = [];
  for (const c of log) {
    const day = dayOf(madeBy(c).time);
    if (days.at(-1)?.day !== day) days.push({ day, commits: [] });
    days.at(-1)!.commits.push(c);
  }
  return (
    <section aria-label="Commits" className={PAGE}>
      {top}
      {days.map(({ day, commits }) => (
        <div key={day} className="grid gap-2">
          <h3 className="flex items-center gap-2 text-meta font-medium text-muted-foreground">
            <GitCommitHorizontal className="size-4" />
            {`Commits on ${day}`}
          </h3>
          <ol aria-label={`Commits on ${day}`} className={cn(BOX, LIST)}>
            {commits.map((c) => (
              <Boundary key={c.oid} of={c}>
                <CommitRow c={c} />
              </Boundary>
            ))}
          </ol>
        </div>
      ))}
      {log.length >= 300 && <p className={NOTE}>The newest 300 commits.</p>}
    </section>
  );
}

// --- Branches

async function branchesView(): Promise<ReactNode> {
  const def = await repo.defaultBranch();
  const names = await repo.branches();
  const row = async (b: string) => {
    const [top] = await repo.log(b, 1);
    const a = top && madeBy(top);
    return (
      <li key={b} className={ITEM}>
        <span className="grid min-w-0 flex-1 gap-1">
          <span className="flex items-center gap-2">
            <button
              type="button"
              title={showMarks(`Show ${b}`)}
              className="max-w-full truncate rounded-md bg-brand/10 px-1.5 py-0.5 font-mono text-meta text-brand outline-none hover:bg-brand/15 focus-visible:ring-2 focus-visible:ring-ring/50"
              onClick={async () => {
                setBranch(b);
                moveTo(await repo.head(b));
                await go(() => ((view = "code"), (path = ""), (isFile = false)));
              }}
            >
              {showMarks(b)}
            </button>
            {b === branch && <span className={BADGE}>showing</span>}
          </span>
          {top && a ? (
            <span className={META}>
              <Avatar name={a.name} email={a.email} size={16} />
              Updated <When ms={a.time} /> {`by ${whoOf(a)}`}
              <Dot />
              <span className="min-w-0 truncate">{summary(top)}</span>
            </span>
          ) : (
            <span className={META}>No commits</span>
          )}
        </span>
        {canWrite && b !== def && (
          <span className="flex items-center gap-0.5">
            <Button
              variant="ghost"
              size="sm"
              onClick={async () => {
                try {
                  await repo.setDefaultBranch(b);
                } catch (e) {
                  return fail(e);
                }
                say(`${b} is the default branch: clones check it out.`);
                await render();
              }}
            >
              Make default
            </Button>
            <ConfirmButton
              ask="Delete?"
              onConfirm={() =>
                void (async () => {
                  try {
                    await repo.deleteBranch(b);
                  } catch (e) {
                    // As git branch -d: commits no other branch or tag has would go with it, and nothing brings them back.
                    if (!(e instanceof CloudError && e.code === "unmerged")) throw e;
                    if (!(await confirm({ title: showMarks(`Delete ${b}?`), text: "Some of its commits may be on no other branch or tag. Those can't be brought back.", action: "Delete" }))) return;
                    await server!.deleteBranch(b, true);
                  }
                  if (branch === b) {
                    setBranch(def);
                    moveTo(await repo.head(def));
                  }
                  say(`Deleted ${b}.`);
                  await render();
                })().catch(fail)
              }
            >
              Delete
            </ConfirmButton>
          </span>
        )}
      </li>
    );
  };
  const group = async (title: string, list: string[]) =>
    list.length ? (
      <Box head={<strong className="font-medium">{title}</strong>}>
        <ul aria-label={title} className={LIST}>
          {await Promise.all(list.map(row))}
        </ul>
      </Box>
    ) : null;
  const others = names.filter((b) => b !== def);
  return (
    <section aria-label="Branches" className={PAGE}>
      <div className={TOOLBAR}>
        <h2 className={PAGE_TITLE}>Branches</h2>
        <Grow />
        {canWrite && (
          <form
            className="flex gap-1.5"
            onSubmit={async (e) => {
              e.preventDefault();
              const name = (e.currentTarget.elements.namedItem("name") as HTMLInputElement).value.trim();
              if (!name || !head) return;
              try {
                await repo.createBranch(name, head);
                say(`Made ${name} from ${branch}.`);
                setBranch(name);
                moveTo(head);
                await render();
              } catch (e) {
                // The store's reason, in its own words (this page's, or the server's answer).
                say(e instanceof Error ? e.message : String(e));
              }
            }}
          >
            <Input name="name" placeholder="new-branch" aria-label="New branch name" spellCheck={false} className="h-control w-44 font-mono text-meta" />
            <Button type="submit" size="sm" disabled={!head}>
              <GitBranch />
              {showMarks(`New branch from ${branch}`)}
            </Button>
          </form>
        )}
      </div>
      {names.length ? (
        await group("Default", names.includes(def) ? [def] : [])
      ) : (
        <Empty>
          <p>Branches start with the first commit.</p>
        </Empty>
      )}
      {await group("Other branches", others)}
    </section>
  );
}

// --- Insights

async function insightsView(): Promise<ReactNode> {
  const top = (
    <div className={TOOLBAR}>
      <BranchPicker />
      <h2 className={PAGE_TITLE}>Insights</h2>
    </div>
  );
  if (!head)
    return (
      <div className={PAGE}>
        {top}
        <Empty>
          <p>{showMarks(`Insights start with the first commit on ${branch}.`)}</p>
        </Empty>
      </div>
    );
  const [act, langs] = await Promise.all([repo.activity(head), repo.languages(head)]);
  const first = act.contributors.reduce((m, p) => Math.min(m, p.first ?? Infinity), Infinity);
  const last = act.contributors.reduce((m, p) => Math.max(m, p.last ?? 0), 0);
  const tile = (label: string, value: string, note?: ReactNode) => (
    <div className={cn(PANEL, "grid gap-0.5")}>
      <span className="text-meta font-medium text-muted-foreground">{label}</span>
      <span className="text-heading">{value}</span>
      {note && <span className={NOTE}>{note}</span>}
    </div>
  );
  return (
    <div className={PAGE}>
      {top}
      <div className="grid grid-cols-4 gap-3 max-md:grid-cols-2">
        {tile("Commits", `${act.commits.toLocaleString("en")}${act.more ? "+" : ""}`, showMarks(`on ${branch}`))}
        {tile("Contributors", act.contributors.length.toLocaleString("en"), "by email")}
        {tile("First commit", Number.isFinite(first) ? dayOf(first) : "–", isTime(first) ? ago(first) : "")}
        {tile("Latest commit", isTime(last) && last ? ago(last) : "–", last ? fullDate(last) : "")}
      </div>
      <Box head={<strong className="font-medium">Commits over time</strong>}>
        <div className={BOX_BODY}>
          <Boundary of={act}>
            <CommitsChart activity={act} />
          </Boundary>
        </div>
      </Box>
      <Box
        head={
          <>
            <strong className="font-medium">Top contributors</strong>
            <Grow />
            <span className={NOTE}>by commits</span>
          </>
        }
      >
        <Boundary of={act}>
          <ContributorsList people={act.contributors} total={act.commits} limit={50} detailed />
        </Boundary>
      </Box>
      <Box
        head={
          <>
            <strong className="font-medium">Languages</strong>
            <Grow />
            <span className={NOTE}>by bytes of code</span>
          </>
        }
      >
        <div className={BOX_BODY}>
          <LanguageBar langs={langs} top={10} bytes />
        </div>
      </Box>
    </div>
  );
}

// --- Repositories

/** What to say when Alto refused: its own words, or `outside` when the page isn't in Alto. */
const refused = (e: unknown, outside: string) => (e instanceof CloudError && e.code !== "no-shell" ? e.message : outside);

async function newRepo() {
  try {
    await alto.newLiveFile();
  } catch (e) {
    say(refused(e, "Open Forge from Alto to make new repositories."));
  }
}

/** One repository in the lists: its name and where it is; a click opens it in its own tab, through Alto. */
function RepoRow({ f, kind }: { f: AppFile; kind: "changed" | "opened" }) {
  const at = kind === "changed" ? f.updatedAt : f.openedAt;
  const open = async () => {
    try {
      await alto.files.open(f.address);
    } catch (e) {
      const gone = e instanceof CloudError && e.code === "no-file";
      say(gone ? `${f.name} isn't there any more, or isn't shared with you now.` : refused(e, "Open Forge from Alto to open it."), 4000);
      if (gone) await render();
    }
  };
  return (
    <li className={cn(ITEM, ITEM_CLICK)} onClick={() => void open()}>
      <span className="grid min-w-0 flex-1 gap-1">
        <span className="flex min-w-0 items-center gap-2">
          <BookMarked className="size-4 shrink-0 text-muted-foreground" />
          <button type="button" className={cn(LINK, "truncate font-medium")} onClick={(e) => (e.stopPropagation(), void open())}>
            {showMarks(f.name)}
          </button>
          {f.shared && <span className={BADGE}>Shared</span>}
        </span>
        <span className={META}>
          {[f.host, f.folder].filter(Boolean).join(" · ")}
          {at !== undefined && (
            <>
              {` · ${kind === "changed" ? "Changed" : "Opened"} `}
              <When ms={at} />
            </>
          )}
        </span>
      </span>
    </li>
  );
}

/** Your repositories (every one you own or that is shared with you) and the ones opened here lately. */
async function reposView(): Promise<ReactNode> {
  // Its own toolbar: a repository may be named "New repository" too, as every new one is at first.
  const top = (
    <div role="toolbar" aria-label="Repositories" className={TOOLBAR}>
      <h2 className={PAGE_TITLE}>Repositories</h2>
      <Grow />
      <Button size="sm" onClick={() => void newRepo()}>
        <Plus />
        New repository
      </Button>
    </div>
  );
  let all: AppFile[];
  let recent: AppFile[];
  try {
    [all, recent] = await Promise.all([alto.files.list(), alto.files.recent({ limit: 5 })]);
  } catch (e) {
    const outside = e instanceof CloudError && e.code === "no-shell";
    return (
      <section className={NARROW}>
        {top}
        <Empty>
          <p>{refused(e, "Open Forge from Alto to see your repositories.")}</p>
          {!outside && (
            <Button size="sm" variant="secondary" onClick={() => void render()}>
              Try again
            </Button>
          )}
        </Empty>
      </section>
    );
  }
  const yours = [...all].sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0) || a.name.localeCompare(b.name));
  const heading = "mt-2 text-title";
  return (
    <section className={NARROW}>
      {top}
      {recent.length > 0 && (
        <>
          <h3 className={heading}>Recent</h3>
          <ul aria-label="Recent" className={cn(BOX, LIST)}>
            {recent.map((f) => (
              <RepoRow key={f.address} f={f} kind="opened" />
            ))}
          </ul>
        </>
      )}
      <h3 className={heading}>Your repositories</h3>
      {yours.length ? (
        <ul aria-label="Your repositories" className={cn(BOX, LIST)}>
          {yours.map((f) => (
            <RepoRow key={f.address} f={f} kind="changed" />
          ))}
        </ul>
      ) : (
        <Empty>
          <p>No repositories yet.</p>
          <Button variant="link" onClick={() => void newRepo()}>
            New repository
          </Button>
        </Empty>
      )}
      <p className={NOTE}>Each repository is a file in Alto. Rename, move, share or delete one in Files.</p>
    </section>
  );
}

// --- The commit bar

async function readBar() {
  if (!changes.size) return void (bar = undefined);
  const paths = [...changes.keys()].sort().slice(0, 50);
  // Whatever can't be read, the bar is there: to commit them, or to drop them.
  const items = await Promise.all(paths.map(async (p) => ({ path: p, status: (await statusOf(p).catch(() => "modified" as const))! })));
  bar = { n: (bar?.n ?? 0) + 1, items };
}

/** What the bar says of where they are. Nothing while they are on the server too. */
function whereNow(): string | undefined {
  if (there in WHERE) return WHERE[there as keyof typeof WHERE];
  const big = server && canWrite ? [...changes].filter(([, data]) => tooBig(data)).map(([p]) => p) : [];
  return big.length ? `Saved only in this browser: ${named(big)} (over ${OBJECT_MAX / 1024 / 1024} MB)` : undefined;
}
const WHERE = {
  slow: "Saving…",
  offline: "Saved only in this browser. Forge keeps trying.",
  full: "Saved only in this browser: commit or discard something.",
};

function CommitBar({ items }: { items: { path: string; status: Status }[] }) {
  const name = useRef<HTMLInputElement>(null);
  const email = useRef<HTMLInputElement>(null);
  const author = readAuthor();
  const asking = !author || editingAuthor;
  const run = () => void commit(asking ? { name: name.current!, email: email.current! } : undefined);
  const enter = (e: React.KeyboardEvent) => {
    // Enter while an input method composes is its own.
    if (e.key === "Enter" && !composing(e) && !commitFirst(e)) {
      e.preventDefault();
      run();
    }
  };
  const more = changes.size - items.length;
  const where = whereNow();
  return (
    <section aria-label="Changes" className="shrink-0 border-t bg-background pb-[env(safe-area-inset-bottom)] shadow-[0_-4px_16px_-8px_oklch(0_0_0/0.12)]">
      <div className="mx-auto grid max-w-7xl gap-2 px-gutter py-2.5">
        <details className="group">
          <summary className="flex cursor-pointer list-none items-center gap-1.5 text-meta font-medium text-muted-foreground [&::-webkit-details-marker]:hidden">
            <ChevronRight className="size-3.5 transition-transform group-open:rotate-90" />
            {`${changes.size} ${changes.size === 1 ? "change" : "changes"} not committed`}
            {where && <span role="status" className="font-normal">{`· ${where}`}</span>}
          </summary>
          <Boundary>
            <ul className="mt-1.5 max-h-48 overflow-y-auto">
              {items.map((c) => (
                <li key={c.path} className="flex min-h-item items-center gap-2">
                  <Mark st={c.status} />
                  <button type="button" className={cn(LINK, "min-w-0 flex-1 truncate font-mono text-meta")} onClick={() => openPath(c.path, true)}>
                    {showMarks(c.path)}
                  </button>
                  {canWrite ? (
                    <Button variant="ghost" size="xs" title="Undo this change" className="text-muted-foreground" onClick={() => void undo(c.path)}>
                      Undo
                    </Button>
                  ) : (
                    changes.get(c.path) && (
                      <Button variant="ghost" size="xs" className="text-muted-foreground" onClick={() => download(baseName(c.path), changes.get(c.path)!)}>
                        Download
                      </Button>
                    )
                  )}
                </li>
              ))}
            </ul>
          </Boundary>
          {more > 0 && <p className={NOTE}>{`and ${more} more`}</p>}
        </details>
        {canWrite ? (
          <div className={cn("flex flex-wrap gap-2", asking ? "items-start" : "items-center")}>
            <Input
              data-commit-message
              defaultValue={oneLine(message)}
              placeholder="Commit message"
              aria-label="Commit message"
              className="h-control-lg min-w-48 flex-1"
              onChange={(e) => {
                message = e.target.value;
                draftSoon(300);
              }}
              onCompositionStart={(e) => (composingIn = e.currentTarget)}
              onCompositionEnd={() => {
                composingIn = undefined;
                draftSoon(300);
              }}
              onKeyDown={enter}
            />
            {asking ? (
              <div className="grid gap-1">
                <span className="flex flex-wrap gap-2">
                  <Input ref={name} placeholder="Your name" aria-label="Author name" defaultValue={author?.name ?? ""} autoComplete="name" className="h-control-lg w-40" onKeyDown={enter} />
                  <Input ref={email} type="email" placeholder="Email" aria-label="Author email" defaultValue={author?.email ?? ""} autoComplete="email" aria-describedby="email-seen" className="h-control-lg w-48" onKeyDown={enter} />
                </span>
                <span id="email-seen" className={NOTE}>
                  {openWeb ? "This repository is open to the web, so anyone can see it." : "Everyone who can open this repository sees it."}
                </span>
              </div>
            ) : (
              <span className={META}>
                <Avatar name={author.name} email={author.email} />
                {`as ${author.name}`}
                <Button variant="link" size="xs" className="px-1" onClick={() => ((editingAuthor = true), void readBar().then(redraw))}>
                  Change
                </Button>
              </span>
            )}
            <span className="flex gap-2 max-sm:w-full">
              <Button
                variant="outline"
                size="lg"
                title="Drop every change"
                className="max-sm:flex-1"
                onClick={() =>
                  askDiscard()
                }
              >
                Discard
              </Button>
              <Button size="lg" className="max-sm:flex-1" disabled={committing} onClick={run}>{showMarks(`Commit to ${branch}`)}</Button>
            </span>
          </div>
        ) : (
          // They were an editor: what they had is theirs still, to take along or drop.
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className={NOTE}>You can only view this repository now, so you can't commit these. Download what you want to keep.</p>
            <Button variant="outline" size="lg" title="Drop every change" onClick={askDiscard}>
              Discard
            </Button>
          </div>
        )}
      </div>
    </section>
  );
}

// --- Rendering

let renderSeq = 0;
/** Makes the page for where it is, then shows it, unless a newer render started meanwhile. */
async function render() {
  // Until it opens, there's no page to make: a Code tab clicked meanwhile would offer to start a repository with history.
  if (!started) return;
  const mine = ++renderSeq;
  if (meta.movedTo) {
    bar = undefined;
    page = { place: "moved", node: <Moved /> };
    return redraw();
  }
  await Promise.all([readHeader(), readBar()]);
  let node: ReactNode;
  try {
    node = await (view === "code"
      ? codeView()
      : view === "history"
        ? historyView()
        : view === "branches"
          ? branchesView()
          : view === "insights"
            ? insightsView()
            : view === "clone"
              ? cloneView()
              : reposView());
  } catch (e) {
    node = <Broken why={e instanceof Error ? e.message : String(e)} />;
  }
  if (mine === renderSeq) {
    page = { place: JSON.stringify([view, branch, path, isFile, creating, editing, shownCommit, historyPath, historyIsFile]), node };
    redraw();
  }
}

async function readHeader() {
  const names = await repo.branches();
  defaultBranch = await repo.defaultBranch();
  if (!names.includes(branch)) names.push(branch);
  branchNames = names.sort();
}

// --- On the server, or on this device

/**
 * This file, just moved to the server and empty there, takes in the repository this device kept for it: its history,
 * name and description (its draft stays this file's). The copy here is deleted only once the server's reads back whole
 * (bringIn); if anything fails, it stays as it was, the next open tries again, and Alto hears of it.
 */
async function adopt() {
  const was = await getMeta(id);
  const named = was && was.name !== NEW_NAME ? was.name : undefined;
  try {
    await bringIn(await Repo.open(await openFs(id)), server!);
    if (named) await server!.setName(named);
  } catch (e) {
    // Only which step failed goes to Alto: an error's words can name a branch.
    alto.reportError("move-to-server-failed", e instanceof MoveFailed ? e.step : "finish");
    return say(`Couldn't move ${named ?? "the repository"} to the server: it stays on this device. ${e instanceof Error ? e.message : String(e)}`, 0);
  }
  // Nothing of it stays on this device; its file says where it went (moved in place: it is this file).
  await deleteRepo(id, true);
  adopted = true;
  say(`Moved ${named ?? "the repository"} to the server.`, 4000);
  if (named) await rename(named);
}

const Moved = () => (
  <section className="mx-auto grid w-full max-w-2xl content-start gap-4 px-gutter pt-12 pb-10">
    <h2 className={PAGE_TITLE}>{showMarks(`${meta.name} moved to the server`)}</h2>
    <p className="text-muted-foreground">Its history and branches are in a repository on the server now. Nothing of it is left in this file: delete it in Files.</p>
    <div>
      <Button onClick={() => void alto.openLiveFile(meta.movedTo!).catch(() => say("Open it from Home."))}>Open it</Button>
    </div>
  </section>
);

// --- Clone

async function makeClonable() {
  try {
    const answer = await alto.requestOpenWeb();
    if (!answer.open) return say("It stays closed to git from the web.");
    openWeb = { ...(answer.url ? { url: answer.url } : {}), since: Date.now() };
    await render();
  } catch (e) {
    fail(e);
  }
}

const Code_ = ({ children, label }: { children: ReactNode; label?: string }) => (
  <code aria-label={label} className="inline-code break-all">
    {children}
  </code>
);

async function cloneView(): Promise<ReactNode> {
  const title = <h2 className={PAGE_TITLE}>Clone with git</h2>;
  const bundleHint = (
    <p className={NOTE}>
      Download it as a git bundle (Code → Clone → Download bundle) and <Code_>git clone</Code_> the file.
    </p>
  );
  if (otherHost)
    return (
      <section aria-label="Clone" className={NARROW}>
        {title}
        <Box className={cn(BOX_BODY, "grid gap-3")}>
          <p>{noCloneUrl()}</p>
          {bundleHint}
        </Box>
      </section>
    );
  if (!server)
    return (
      <section aria-label="Clone" className={NARROW}>
        {title}
        <Box className={cn(BOX_BODY, "grid gap-3")}>
          <p>This repository is only on this device. Open it signed in to Alto and it moves to the server, where you can make it clonable with git.</p>
          <p className={NOTE}>
            Or download it as a git bundle (Code → Clone → Download bundle) and <Code_>git clone</Code_> the file.
          </p>
        </Box>
      </section>
    );
  const [refs, tokens] = await Promise.all([server.refs(), server.tokens().catch(() => [] as GitToken[]), readOpenWeb()]);
  // The owner also sees everyone else's tokens, by name, to revoke a person's all at once.
  const isOwner = refs.role === "owner";
  const [people, profiles] = await Promise.all([isOwner ? server.peoplesTokens().catch(() => []) : [], isOwner && worker ? worker.profiles().catch(() => []) : []]);
  const nameOf = (user: string) => profiles.find((p) => p.id === user)?.name ?? "Someone";
  const url = cloneUrl();
  return (
    <section aria-label="Clone" className={NARROW}>
      {title}
      <Box className={cn(BOX_BODY, "grid gap-3")}>
        {url ? (
          <div className="flex items-center gap-2 rounded-control bg-muted px-3 py-2">
            <code aria-label="Clone URL" className="min-w-0 flex-1 font-mono text-meta break-all">
              {url}
            </code>
            <Button variant="outline" size="sm" onClick={() => void copy(url, "clone URL")}>
              <Copy />
              Copy
            </Button>
          </div>
        ) : openWeb ? (
          <p>{noCloneUrl()}</p>
        ) : (
          <p>Only you and the people you share it with in Alto reach this repository. To clone and push it with git from any computer, open it to the web.</p>
        )}
        {url && (
          <p className={NOTE}>
            <Code_>{cloneCommand(url)}</Code_> asks for a password: give it a token from below. Any user name works.
          </p>
        )}
        {url && (
          <p className={NOTE}>
            It is the file's address. Rename or move the file and it changes: then run <Code_>{"git remote set-url origin <new URL>"}</Code_> in your clones.
          </p>
        )}
        {!url &&
          !openWeb &&
          (refs.role === "owner" ? (
            <div>
              <Button onClick={() => void makeClonable()}>Make clonable</Button>
            </div>
          ) : (
            <p className={NOTE}>Ask its owner to make it clonable.</p>
          ))}
      </Box>
      <h3 className="mt-2 text-title">Git access tokens</h3>
      <p className={NOTE}>{`Yours, for this repository. A token can ${refs.role === "viewer" ? "fetch" : "fetch and push"} until you revoke it or lose access to the file.`}</p>
      <form
        className="flex gap-2"
        onSubmit={async (e) => {
          e.preventDefault();
          const input = e.currentTarget.elements.namedItem("token") as HTMLInputElement;
          try {
            freshToken = (await server!.createToken(input.value.trim() || "git")).token;
            await render();
          } catch (err) {
            fail(err);
          }
        }}
      >
        <Input name="token" placeholder="Name it, like laptop" aria-label="Token name" maxLength={60} className="h-control-lg flex-1" />
        <Button type="submit" variant="outline" size="lg">
          <KeyRound />
          Create token
        </Button>
      </form>
      {freshToken && (
        <div className="grid gap-2 rounded-xl bg-emerald-500/10 p-3">
          <div className="flex items-center gap-2">
            <code aria-label="New token" className="min-w-0 flex-1 font-mono text-meta break-all">
              {freshToken}
            </code>
            <Button variant="outline" size="sm" onClick={() => void copy(freshToken!, "token")}>
              <Copy />
              Copy
            </Button>
          </div>
          <p className={NOTE}>Copy it now: it isn't shown again.</p>
        </div>
      )}
      {tokens.length ? (
        <ul aria-label="Git access tokens" className={cn(BOX, LIST)}>
          {tokens.map((t) => (
            <li key={t.id} className={ITEM}>
              <span className="grid min-w-0 flex-1 gap-1">
                <span className="flex items-center gap-2 font-medium">
                  <KeyRound className="size-4 text-muted-foreground" />
                  {t.name}
                </span>
                <span className={META}>{`Made ${ago(t.created)} · ${t.used ? `used ${ago(t.used)}` : "not used yet"}`}</span>
              </span>
              <ConfirmButton
                ask="Revoke?"
                onConfirm={() =>
                  void (async () => {
                    await server!.revokeToken(t.id);
                    if (freshToken) freshToken = undefined;
                    await render();
                  })().catch(fail)
                }
              >
                Revoke
              </ConfirmButton>
            </li>
          ))}
        </ul>
      ) : (
        <p className={NOTE}>No tokens yet.</p>
      )}
      {people.length > 0 && (
        <>
          <h3 className="mt-2 text-title">Other people's tokens</h3>
          <ul aria-label="Other people's tokens" className={cn(BOX, LIST)}>
            {people.map((p) => (
              <li key={p.user} className={ITEM}>
                <span className="grid min-w-0 flex-1 gap-1">
                  <span className="font-medium break-all">{nameOf(p.user)}</span>
                  <span className={META}>{`${p.tokens} ${p.tokens === 1 ? "token" : "tokens"} · ${p.used ? `used ${ago(p.used)}` : "not used yet"}`}</span>
                </span>
                <ConfirmButton
                  ask="Revoke all?"
                  onConfirm={() =>
                    void (async () => {
                      await server!.revokeTokensOf(p.user);
                      await render();
                    })().catch(fail)
                  }
                >
                  Revoke all
                </ConfirmButton>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}

// --- The page

const TABS: { view: View; label: string; icon: LucideIcon }[] = [
  { view: "code", label: "Code", icon: Code },
  { view: "history", label: "Commits", icon: History },
  { view: "branches", label: "Branches", icon: GitBranch },
  { view: "insights", label: "Insights", icon: ChartColumn },
  { view: "clone", label: "Clone", icon: Terminal },
];

function Header({ v }: { v: typeof shown }) {
  return (
    <header className="shrink-0 border-b bg-background pt-[env(safe-area-inset-top)]">
      <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-x-3 gap-y-1 px-gutter pt-3">
        <BookMarked aria-hidden className="size-5 shrink-0 text-muted-foreground" />
        <nav aria-label="Repository" className="flex min-w-0 items-center gap-1.5 text-title font-normal">
          <button type="button" className={cn(LINK, "text-muted-foreground hover:text-foreground")} onClick={() => openView("repos")}>
            Repositories
          </button>
          <span aria-hidden className="text-muted-foreground/60">
            /
          </span>
          <h1 className="min-w-0 text-title">
            {v.naming ? (
              <Input
                autoFocus
                aria-label="Repository name"
                maxLength={80}
                defaultValue={v.name}
                className="h-control w-64 text-title"
                onFocus={(e) => e.target.select()}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !composing(e) && !commitFirst(e)) e.currentTarget.blur();
                  else if (escapes(e)) setNaming(false);
                }}
                onBlur={(e) => {
                  if (!naming) return;
                  setNaming(false);
                  void rename(e.target.value).catch(fail);
                }}
              />
            ) : (
              <button type="button" title="Rename this repository" className={cn(LINK, "block max-w-full truncate")} onClick={() => setNaming(true)}>
                {showMarks(v.name)}
              </button>
            )}
          </h1>
        </nav>
        {v.started && (
          <span className="flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-meta text-muted-foreground [&_svg]:size-3.5">
            {server ? <Cloud /> : <Laptop />}
            {server ? "On the server" : "On this device"}
          </span>
        )}
        <span role="status" aria-live="polite" className="ml-auto min-w-0 text-meta break-words text-muted-foreground max-sm:basis-full">
          {v.status}
        </span>
      </div>
      <nav aria-label="Views" className="mx-auto flex max-w-7xl gap-1 overflow-x-auto px-gutter [scrollbar-width:none]">
        {TABS.map((t) => (
          <button
            key={t.view}
            type="button"
            aria-pressed={v.view === t.view}
            onClick={() => openView(t.view)}
            className="relative flex h-subbar shrink-0 items-center gap-1.5 px-2 text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 aria-pressed:font-medium aria-pressed:text-foreground aria-pressed:after:absolute aria-pressed:after:inset-x-1 aria-pressed:after:-bottom-px aria-pressed:after:h-0.5 aria-pressed:after:rounded-full aria-pressed:after:bg-foreground [&_svg]:size-4"
          >
            <t.icon />
            {t.label}
            {t.view === "branches" && v.started && <span className={BADGE}>{v.branches}</span>}
          </button>
        ))}
      </nav>
    </header>
  );
}

/** Under the header: a repository on this device moves to the server when it's opened signed in. */
const Notice = () => (
  <div role="note" className="shrink-0 border-b bg-sidebar">
    <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-x-3 gap-y-2 px-gutter py-2.5 text-muted-foreground">
      <Laptop className="size-4 shrink-0" />
      <span className="min-w-0 flex-1">This repository is only on this device. Sign in to Alto and open it again: it moves to the server, where your other devices open it and you can make it clonable.</span>
    </div>
  </div>
);

/** Changes are here from before Forge noted whose they are: nothing of them shows until the person says that they are theirs. */
const Someones = ({ said }: { said: "ask" | "no" }) => (
  <div role="note" className="shrink-0 border-b bg-sidebar">
    <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-x-3 gap-y-2 px-gutter py-2.5">
      <span className="min-w-0 flex-1 basis-72">
        {said === "ask" ? "This browser has changes to this repository that weren't committed, and Forge doesn't know whose they are. Are they yours?" : "They won't show in your account. Nothing was deleted."}
      </span>
      <span className="flex gap-2">
        {said === "ask" ? (
          <>
            <Button variant="outline" size="sm" onClick={() => void answerWhose(true).catch(fail)}>
              They're mine
            </Button>
            <Button variant="ghost" size="sm" onClick={() => void answerWhose(false).catch(fail)}>
              Not mine
            </Button>
          </>
        ) : (
          <Button variant="outline" size="sm" onClick={() => void answerWhose("undo").catch(fail)}>
            Undo
          </Button>
        )}
      </span>
    </div>
  </div>
);

/** Before an upload replaces files with changes not committed yet: replace them, keep both, or upload nothing. */
function UploadAsk({ paths, answer }: { paths: string[]; answer: (a: Answer) => void }) {
  const one = paths.length === 1;
  return (
    <AlertDialog open onOpenChange={(open) => !open && answer("cancel")}>
      <AlertDialogContent className="sm:max-w-md">
        <AlertDialogHeader>
          <AlertDialogTitle>{one ? showMarks(`Replace your changes to ${baseName(paths[0]!)}?`) : `Replace your changes to ${paths.length} files?`}</AlertDialogTitle>
          <AlertDialogDescription asChild>
            <div className="grid gap-2">
              <p>{one ? "This file has changes you haven't committed. The upload would replace them." : "These files have changes you haven't committed. The upload would replace them."}</p>
              {!one && (
                <ul className="max-h-40 overflow-y-auto font-mono text-meta">
                  {paths.map((p) => (
                    <li key={p} className="truncate">
                      {showMarks(p)}
                    </li>
                  ))}
                </ul>
              )}
              <p>{`Keep both puts the upload beside ${one ? "it" : "each"}, named "(copy)".`}</p>
            </div>
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction variant="outline" onClick={() => answer("both")}>
            Keep both
          </AlertDialogAction>
          <AlertDialogAction variant="destructive" onClick={() => answer("replace")}>
            Replace
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

const subscribe = (r: () => void) => (redraws.add(r), () => void redraws.delete(r));

/** In place of a page that couldn't be drawn. The header, and the changes not committed yet, are outside it. */
const Broken = ({ why }: { why?: string }) => (
  <div className={PAGE}>
    <Empty>
      <p>This page couldn't be shown.</p>
      {why && <p className={NOTE}>{showMarks(why)}</p>}
    </Empty>
  </div>
);

function Forge() {
  const v = useSyncExternalStore(subscribe, () => shown);
  return (
    <div className="flex h-dvh flex-col text-body">
      <Boundary of={v}>
        <Header v={v} />
      </Boundary>
      {v.started && local && !v.moved && <Notice />}
      {v.someones && <Someones said={v.someones} />}
      <main ref={(e) => void (scroller = e)} className="min-h-0 flex-1 overflow-y-auto">
        {/* Each place is a page of its own: nothing typed on one stays on the next. */}
        {v.page.node ? (
          <div key={v.page.place} className="contents">
            <Boundary of={v.page.node} instead={<Broken />}>
              {v.page.node}
            </Boundary>
          </div>
        ) : (
          <Opening failed={v.openFailed} />
        )}
      </main>
      {v.bar && (
        <Boundary key={v.bar.n}>
          <CommitBar items={v.bar.items} />
        </Boundary>
      )}
      {v.asking && <UploadAsk paths={v.asking.paths} answer={v.asking.answer} />}
    </div>
  );
}

// --- Start

/** Before the first page: a line while the repository opens, or why it didn't and Try again. */
function Opening({ failed }: { failed?: string }) {
  if (failed === undefined) {
    return (
      <p className="flex items-center justify-center gap-2 py-10 text-muted-foreground">
        <LoaderCircle aria-hidden className="size-4 animate-spin" />
        Opening the repository…
      </p>
    );
  }
  return (
    <div role="alert" className="flex flex-col items-center gap-2 px-gutter py-10 text-center">
      <p>The repository didn't open.</p>
      <p className={cn(NOTE, "break-words")}>{failed}</p>
      <Button className="mt-1" variant="outline" size="sm" onClick={openRepository}>
        <RotateCcw />
        Try again
      </Button>
    </div>
  );
}

function openRepository() {
  openFailed = undefined;
  redraw();
  start().catch((e: unknown) => {
    openFailed = e instanceof Error ? e.message : String(e);
    redraw();
  });
}

alto.onLiveFileRemoved(async (ids) => {
  for (const gone of ids) await deleteRepo(gone).catch(() => {});
});

// Another tab of this origin saved: this repository (reload it), or named one (the list).
channel.addEventListener("message", async (e: MessageEvent<{ type: string; id: string; at?: string }>) => {
  if (!repo) return;
  if (e.data?.id === id && e.data.type === "saved" && local) {
    local.fs.load(await loadFiles(id));
    local.reset();
    moveTo(await local.head(branch));
    await render();
  } else if (e.data?.type === "draft" && started && e.data.at === slot()) {
    // Another window kept or committed this person's changes: they come here, beside what this one hasn't kept yet.
    if (await saveStaged()) await render();
  } else if (e.data?.id === id && e.data.type === "meta") {
    meta = (await getMeta(id)) ?? meta;
    void nameFile();
    if (meta.movedTo) await render();
  } else if (view === "repos" && e.data?.type === "meta") await render();
});

// Back to a repository on the server: git pushes and other people may have moved it.
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible" && view === "repos") return void render();
  if (document.visibilityState !== "visible" || !server) return;
  server.reset();
  togetherSoon();
  void (async () => {
    moveTo(await server!.head(branch));
    const moved = await movedUnder(head);
    if (moved.size) say(`${named([...moved.keys()])} changed on ${branch} since your edit.`, 0);
    await render();
  })().catch(() => {});
});

async function start() {
  let file: Awaited<ReturnType<typeof alto.liveFile>>;
  try {
    file = await alto.liveFile();
    id = file?.id ?? "primary";
  } catch {
    id = "dev";
  }
  const had = await getMeta(id);
  meta = had ?? { id, name: NEW_NAME };
  // Alto moves a file on this device to the person's host as soon as one takes it (signed in), keeping its id: the
  // repository this origin kept for it moves into it below. Signed out, it stays here.
  // A file in the Alto cloud: its LiveWorker holds the repository. Anything else keeps it on this device.
  if (file?.kind === "cloud" && file.actor) {
    worker = await alto.liveWorkers.open(file.actor);
    server = new ServerRepo(worker);
    repo = server;
    otherHost = !file.actor.startsWith("cloud-");
    await readOpenWeb();
    const refs = await server.refs();
    canWrite = refs.role !== "viewer";
    const typed = typedName(file.title);
    if (refs.name) meta = { ...meta, name: refs.name };
    else if (typed && meta.name === NEW_NAME) {
      // Made through New with a name: the repository takes it, rather than renaming the file "New repository".
      meta = { ...meta, name: typed };
      if (canWrite) await server.setName(typed).catch(() => {});
    }
    await putMeta(meta);
    // Only into the person's own, empty repository, never one shared with them. The copy here goes once the server's
    // reads back whole, so a move cut short runs again on the next open.
    if (!Object.keys(refs.branches).length && worker.roles.includes("owner")) {
      if (had && !had.movedTo && (await hasRepo(id))) await adopt();
    }
  } else {
    // v1, a repository on this device. Remove this path on Jan 12, 2027 (fs.ts, store.ts's git and moves,
    // adopt, move.ts, the Moved screen, Repo's bundle and pack code): until then, each one moves itself to the server
    // the first time it is opened (below).
    if (!had) await putMeta(meta);
    local = await Repo.open(await openFs(id));
    repo = local;
  }
  const names = await repo.branches();
  let remembered: string | null = null;
  try {
    remembered = localStorage.getItem(`codestorage:branch:${id}`);
  } catch {
    /* none */
  }
  branch = remembered && names.includes(remembered) ? remembered : await repo.defaultBranch();
  moveTo(await repo.head(branch));
  // A person's once it is known who it is (followStaged).
  await saveStaged();
  void nameFile();
  started = true;
  await followStaged();
  await reopen();
  await render();
}

createRoot(document.getElementById("root")!).render(<Forge />);
openRepository();
