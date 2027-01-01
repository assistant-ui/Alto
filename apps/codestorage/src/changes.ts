import { CloudError } from "@alto-os/sdk";
import { confirm } from "alto-ui";
import { onPageAway } from "alto-ui/on-page-away";
import { SentWords } from "alto-ui/sent-words";
import { type Author, type Entry, plainIdent } from "../shared/git";
import { ownKept, type Own } from "alto-ui/own-kept";
import { channel } from "./store";
import { together } from "./there";
import { blobId, claim, DOUBT, isNothing, movedOut, nothing, notTheirs, pageLock, part, since, unclaimed, write, type Kept, type Staged } from "./staged";
import { same } from "../shared/versions";
import { withEnds } from "alto-ui/line-hunks";
import { named } from "alto-ui/named";
import { plural } from "./ui";
import { baseName, committed, going, head, isCommitted, oidAt, parentDir, show, showAt, treeAt } from "./committed";
import { type Began, changeEdits, editKey, isOf, joinNew, type KeptEdits, listOf, reopen } from "./kept-edits";
import { openPath, showAgain, shut, unborn } from "./navigation";
import { render } from "./render";
import { id, local, repo, server } from "./repository";
import { fail, say } from "./say";
import {
  branch,
  canWrite,
  isFile,
  path,
  redraw,
  setCanWrite,
  setEditing,
  setEditingAuthor,
  setSomeones,
  started,
} from "./state";

const AUTHOR_KEY = "codestorage:author";

export const enc = (s: string) => new TextEncoder().encode(s);
export let changes: Staged = new Map();
/** What each changed path was (its blob id, or null: none) on the commit its first edit began on: put() notes it. */
let bases = new Map<string, string | null>();
export let message = "";
/** The message of the commit that is on its way, as the box has it. */
let sent: SentWords | undefined;
/** What was just committed, and the message's box that still begins with it, until the bar is drawn anew. */
let taken: { sent: SentWords; box: Element | null } | undefined;
/** `box`: the one it was typed in. */
export function setMessage(next: typeof message, box?: Element) {
  message = box && box === taken?.box ? taken.sent.after(next) : next;
  sent?.saw(message);
}
/** Which ones that question, and their answer, is about. */
let asked: string[] = [];
let draftTimer: ReturnType<typeof setTimeout> | undefined;

// --- Changes

/** Whose changes the page has (own.who). None: it isn't known, or nobody is signed in. A repository on this device has the device's. */
let whose: string | undefined;
export const THIS_PAGE = crypto.randomUUID();
void navigator.locks?.request(pageLock(THIS_PAGE), () => new Promise(() => {}));
/** Where they are kept (staged.ts). */
export const slot = () => (local ? id : `${id}\n${whose ?? DOUBT + THIS_PAGE}`);
/** They are as they were kept here last, by this window or another: what differs is still to be kept. */
let kept: { at: Kept } = { at: nothing() };
/** Counts whose they are: what a save for the one before answers isn't for this page any more. */
let era = 0;
let saves: Promise<unknown> = Promise.resolve();

/** Keeps them after what goes on now; `ms` later for a message being typed, as each save writes all of them. */
export function draftSoon(ms = 0) {
  clearTimeout(draftTimer);
  draftTimer = setTimeout(() => void saveStaged().then((others) => (others ? render(true) : undefined)).catch(fail), ms);
}
// Back from the browser's back/forward cache: what was put down as it went is taken in before it is changed again.
addEventListener("pageshow", (e: PageTransitionEvent) => e.persisted && started && void saveStaged().catch(fail));
// Nothing staged waits for a page that goes.
const saveNow = () => void (started && !isNothing(since(kept.at, { changes, bases, message })) && saveStaged().catch(() => {}));
onPageAway(saveNow, () => started && part(slot(), THIS_PAGE, since(kept.at, { changes, bases, message })));

/** The commit message's box while an input method composes in it. One that was drawn anew since isn't on the page. */
let composingIn: HTMLInputElement | undefined;
export const setComposingIn = (next: typeof composingIn) => void (composingIn = next);
/** The box has one line. */
export const oneLine = (text: string) => text.replaceAll("\n", " ");
/**
 * Another window's or device's words come into the commit message, at once also in its box: a letter typed next is typed with
 * them there, and the box keeps the focus, which one drawn anew wouldn't. False where no box is on the page.
 */
function takeMessage(next: string): boolean {
  const mine = message;
  message = next;
  sent?.saw(oneLine(next));
  const box = document.querySelector<HTMLInputElement>("[data-commit-message]");
  if (!box) return false;
  const { selectionStart, selectionEnd } = box;
  taken = undefined;
  box.value = oneLine(next);
  if (box !== document.activeElement) return true;
  // Where the person's own line is now.
  const by = Math.max(0, `\n${next}\n`.lastIndexOf(`\n${mine}\n`));
  box.setSelectionRange((selectionStart ?? mine.length) + by, (selectionEnd ?? mine.length) + by);
  return true;
}

/** Keeps what the page changed, and takes what another window did meanwhile: whether there was any. `committed`: as staged.ts has it. */
export function saveStaged(committed?: ReadonlyMap<string, string | null>): Promise<boolean> {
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
      const was = await oidAt(head, p).catch(() => undefined);
      if (was !== undefined && !bases.has(p)) bases.set(p, was);
    }
    return others;
  });
  saves = run.catch(() => {});
  return run;
}

/** Where the person's changes are besides this browser: on the server too, or why not. */
export let there: "saved" | "saving" | "slow" | "offline" | "full" = "saved";
let thereTimer: ReturnType<typeof setTimeout> | undefined;
let thereRun: Promise<void> | undefined;
const sayThere = (next: typeof there) => {
  if (there !== next) ((there = next), redraw());
};
/** Brings this device's and the server's together (there.ts), `ms` from now. A repository of this device has no other place. */
export function togetherSoon(ms = 0) {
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
      if (await saveStaged()) await render(true);
    } catch (e) {
      if (of !== era) return;
      const code = e instanceof CloudError ? e.code : "";
      if (code === "draft-full" || code === "draft-file") return sayThere("full");
      // Somebody else is signed in: Alto starts the page again.
      if (code === "another-person") return;
      if (code === "forbidden" && canWrite) {
        // Made a viewer while this was open.
        setCanWrite((await server!.refs(true).catch(() => undefined))?.role !== "viewer");
        if (!canWrite) return (togetherSoon(1000), await render(true));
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
export const setAdopted = (next: typeof adopted) => void (adopted = next);
/** The page has the changes of who it is now: what it has from before that was known goes along, never to somebody else. */
export async function followStaged() {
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
  setSomeones(ids.length ? "ask" : undefined);
}
/** They said whether those are theirs. */
export async function answerWhose(mine: boolean | "undo") {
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
    if (who === whose) setSomeones(mine === false ? "no" : "ask");
  }
  await render();
}

/** What `p`, as the page has it, was on the commit it is of or was changed on. */
export const baseOf = async (at: string | undefined, p: string) => (changes.has(p) ? bases.get(p) : oidAt(at, p));

/** Changes `p` to `data`; `was` is its base (bases) if this is its first change. */
export function put(p: string, data: Uint8Array | null, was: string | null) {
  if (!changes.has(p)) bases.set(p, was);
  changes.set(p, data);
}

/** Paths of `of` that `tip` has other than `was`, as they were when first changed: each one's id there now (or null). */
export async function movedUnder(tip: string | undefined, of = changes, was = bases): Promise<Map<string, string | null>> {
  const trees = new Map<string, Promise<Map<string, Entry>>>();
  const tree = (dir: string) => {
    if (!trees.has(dir)) trees.set(dir, tip === head ? committed(dir) : treeAt(tip, dir));
    return trees.get(dir)!;
  };
  // Just as they are here, as from a commit whose answer was lost: they count as changed on `tip`.
  const sent = new Map<string, string | null>();
  const now = await Promise.all(
    [...of].map(async ([p, data]) => {
      const oid = (await tree(parentDir(p))).get(baseName(p))?.oid ?? null;
      if (tip && oid !== was.get(p) && oid === (data && (await blobId(data)))) sent.set(p, oid);
      return [p, oid] as const;
    }),
  );
  for (const [p, oid] of sent) was.set(p, oid);
  return new Map(now.filter(([p, oid]) => oid !== was.get(p)));
}

/** Counts edits kept, undone or dropped: one finishing after a later one (a slow ⌘S, then another) stages nothing. */
let edits = 0;
export const countEdit = () => ++edits;

/**
 * Whether another window or device changed `p` since the person saw `seen` there (undefined: no change). Asked in the same
 * step as what would replace it: their change may come in at every wait.
 */
export const changedSince = (p: string, seen: Uint8Array | null | undefined) => changes.has(p) && !same(changes.get(p), seen);

/**
 * Deletes `p`, whose change the person saw is `seen` (undefined: none). False: another window or device changed it since,
 * and that stays. `at`, here and in stageText: the commit the page was drawn from. The page may be going to another by now.
 */
export async function stageDelete(at: string | undefined, p: string, seen: Uint8Array | null | undefined): Promise<boolean> {
  const [committedFile, was] = [await isCommitted(p), await oidAt(at, p)];
  if (changedSince(p, seen)) return false;
  if (committedFile) put(p, null, was);
  else changes.delete(p);
  draftSoon();
  return true;
}

/**
 * Stages `text`, typed over `from` (the bytes edited), written as `from` was: a text box gives back LF line endings
 * and no byte order mark, so the lines that weren't changed keep their CRLF, and a file with a mark keeps it.
 * `began`: what the text box began from. Where that isn't `from`'s text, the file was undone or somebody committed it
 * meanwhile: a commit asks if it isn't at `began.base` now (movedUnder).
 */
export async function stageText(at: string | undefined, p: string, text: string, from: Uint8Array, began: Began): Promise<boolean> {
  const mine = ++edits;
  const was = new TextDecoder().decode(from);
  const bom = from[0] === 0xef && from[1] === 0xbb && from[2] === 0xbf;
  const bytes = enc((bom ? "\uFEFF" : "") + withEnds(was, text));
  const on = head;
  const baseOid = await oidAt(at, p);
  const typedOn = began.was === was.replace(/\r\n?/g, "\n") ? baseOid : (began.base ?? null);
  // The file as it was is no change only where the head has it so, too, and is still the head once that is read.
  const base = at && (await isCommitted(p)) && (await oidAt(on, p)) === baseOid ? await repo.read(at, p) : undefined;
  if (mine !== edits) return false;
  if (on === head && base && same(base, bytes)) changes.delete(p);
  else put(p, bytes, typedOn);
  draftSoon();
  return true;
}

export async function undo(p: string) {
  edits++;
  changes.delete(p);
  draftSoon();
  if (path === p) {
    setEditing(false);
    // An added file is gone with its change: show its folder.
    if (isFile && !(await isCommitted(p).catch(() => false))) return openPath(parentDir(p), false);
  }
  await shut();
}

export function askDiscard() {
  // As the question says it: what another window or device stages or types while it is open stays.
  const files = new Map(changes);
  const said = message;
  const typed = listOf(own.kept<KeptEdits>(editKey())).filter((k) => k.branch === branch && files.has(k.path));
  const discard = () => {
    edits++;
    changeEdits((all) => all.filter((k) => !typed.some((d) => isOf(d.branch, d.path)(k) && d.text === k.text)));
    changes = new Map([...changes].filter(([p, data]) => !files.has(p) || !same(files.get(p), data)));
    if (message === said) message = "";
    setEditing(false);
    draftSoon();
    void shut();
  };
  const also = typed.length ? `, and what you typed in ${named([...new Set(typed.map((k) => k.path))])} and didn't finish` : "";
  void confirm({ title: `Discard ${plural(files.size, "change")}?`, text: `Your changes and commit message are dropped${also}. This can't be undone.`, action: "Discard" }).then((yes) => yes && discard());
}

/** Who commits: the person's alone, as the next one would commit in their name. */
export function readAuthor(): Author | undefined {
  const a = own.kept<Author>(AUTHOR_KEY);
  return a?.name && a.email ? a : undefined;
}

export let committing = false;
/** Commits the changes to `at`, the branch the button names; `typed` is the author asked for in the bar, else the one kept. */
export async function commit(at: string, typed?: { name: HTMLInputElement; email: HTMLInputElement }) {
  if (committing) return;
  if (going !== at) return say(`Not committed: you went to ${going} meanwhile.`);
  const author = typed ? { name: plainIdent(typed.name.value.trim()), email: plainIdent(typed.email.value.trim()) } : readAuthor();
  if (!author?.name || !author.email) {
    (author?.name ? typed?.email : typed?.name)?.focus();
    return say("Add your name and email: git records them with each commit.");
  }
  if (!message.trim()) {
    document.querySelector<HTMLInputElement>("[data-commit-message]")?.focus();
    return say("Write a commit message.");
  }
  // As it is at the press: what is typed from here on is for the next one.
  const said = message;
  const staged = new Map(changes);
  const on = new Map(bases);
  const by = own.who();
  const words = (sent = new SentWords(oneLine(said)));
  committing = true;
  say(`Committing ${plural(changes.size, "change")}…`, 0);
  try {
    // The changes go on `tip` only (expect): a path a commit since changed under them stops the commit, once. It then
    // counts as changed on `tip`, so committing again puts this version over theirs.
    // Read now: from the head the page last read, the server refuses the commit wherever the branch moved since.
    // Where it can't be read, that one still does: `expect` holds it to the branch not having moved.
    let tip = await (server ? server.headNow(at).catch(() => repo.head(at)) : repo.head(at));
    // Deleted elsewhere: a commit would start it again with no history, holding the changed files alone.
    if (!tip && (await repo.branches()).length) {
      await showAgain();
      say(`Not committed: ${at === unborn ? "the repository has other branches now" : `${at} was deleted`}.`, 0);
      // Not moved (an editor is open on it): the page stays as it is.
      return void (branch === at || (await render()));
    }
    let moved = await movedUnder(tip, staged, on);
    const blobs = new Map(moved.size ? [] : await Promise.all([...staged].map(async ([p, data]) => [p, data && (await blobId(data))] as const)));
    let skip = !!tip && !moved.size && [...blobs].every(([p, blob]) => on.get(p) === blob);
    // Nothing to commit, as far as the page knows: somebody may have taken it back since.
    const now = skip && server ? await server.headNow(at) : tip;
    if (now !== tip) {
      tip = now;
      // With the branch gone, a deleted file isn't where it was either.
      moved = tip ? await movedUnder(tip, staged, new Map(blobs)) : new Map([...staged.keys()].map((p) => [p, null]));
      skip = !moved.size;
    }
    if (going !== at) return say(`Not committed: you went to ${going} meanwhile.`);
    // The files may take long to go up: on another branch by now, the changes are still from where they were.
    const stop = async () => {
      if (going !== at) return say(`Not committed: ${named([...moved.keys()])} changed on ${at} since your edit. You're on ${going} now.`, 0);
      for (const [p, oid] of moved) bases.set(p, oid);
      draftSoon();
      showAt(at, tip);
      say(`${named([...moved.keys()])} changed on ${at} since your edit. Commit again to keep your version.`, 0);
      await render();
    };
    if (moved.size) return void (await stop());
    const whole = { branch: at, message: said, author, changes: staged, expect: tip ?? null };
    // Somebody committed while the files went up: on theirs, unless a path of these changed there, or all of them are as they are here.
    const again = async () => {
      tip = await server!.headNow(at);
      if (!tip) throw new Error(`Not committed: ${at} was deleted.`);
      moved = await movedUnder(tip, staged, on);
      skip = !moved.size && [...blobs].every(([p, blob]) => on.get(p) === blob);
      return moved.size || skip ? undefined : tip;
    };
    let oid: string | undefined;
    try {
      if (!skip) oid = await (server ? server.commit({ ...whole, again }) : local!.commit(whole));
    } catch (e) {
      if (moved.size) return void (await stop());
      if (!skip) throw e;
    }
    // Only for who pressed it: somebody else may be there by now.
    if (own.who() === by) own.keep(AUTHOR_KEY, author);
    setEditingAuthor(false);
    // What was staged or written meanwhile, here or in another window, isn't in it.
    changes = new Map([...changes].filter(([p, data]) => !staged.has(p) || !same(staged.get(p), data)));
    taken = { sent: words, box: document.querySelector("[data-commit-message]") };
    message = message === said ? "" : words.after(message);
    setEditing(false);
    // One of them changed again, here or there, was changed on this commit: at the next, nobody else has changed it since.
    for (const [p, blob] of blobs) if (changes.has(p)) bases.set(p, blob);
    await saveStaged(blobs);
    showAt(at, oid ?? tip);
    say(oid ? `Committed ${oid.slice(0, 7)} to ${at}.` : `${at} has your changes already.`);
    // Somebody may have committed on it since.
    if (going === at) await show(at).catch(() => {});
    await render();
  } catch (e) {
    fail(e);
  } finally {
    committing = false;
    sent = undefined;
    redraw();
  }
}

/** A file's bytes: the change waiting for a commit, else the commit's. */
export async function bytesOf(p: string): Promise<Uint8Array | null | undefined> {
  if (changes.has(p)) return changes.get(p);
  return head ? repo.read(head, p) : undefined;
}

try {
  // Before Dec 28, 2026 the author was kept for whoever came next.
  localStorage.removeItem(AUTHOR_KEY);
} catch {
  // Storage blocked: none was kept.
}
/** Somebody signed out of this page: it shows nothing more. What still comes in is theirs, and kept as theirs. */
let over = false;
/**
 * A new document has none of it: no variable, no open question, no answer on its way. Only once Alto says how the sign-out
 * ended: until then a page that starts could still be given the sign-in that ends. Once for each sign-out Alto tells of.
 */
const startAgain = () => void saveStaged().catch(() => {}).finally(() => location.reload());
export const own: Own = ownKept({
  left() {
    over = true;
    // A field taken away isn't one they finished: some save what is in them as they are left.
    addEventListener("focusout", (e) => e.stopImmediatePropagation(), true);
    document.documentElement.style.display = "none";
    document.body.replaceChildren();
  },
  asked: () => over && startAgain(),
  // One left open before: its editor again, unless they have gone to another file.
  known(_, now) {
    if (over) return startAgain();
    // The commit bar knows its author, and the changes are theirs.
    if (started) void followStaged().then(() => render(true), fail);
    joinNew(now);
    if (now.has(editKey())) return own.change<KeptEdits>(editKey(), (_, there) => [...listOf(now.get(editKey()) as KeptEdits), ...listOf(there)]);
    if (started) void reopen().then((there) => (there ? render(true) : undefined));
  },
});
