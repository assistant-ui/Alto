import { alto } from "@alto-os/sdk";
import { errorText } from "alto-ui/error-text";
import { inTime, listFrame, visibleFirst } from "alto-ui/in-time";
import { ownKept } from "alto-ui/own-kept";
import type { About } from "../backend/src/host";
import type { Edit } from "../shared/doc";
import { canMove, type Listed } from "./page-tree";

/**
 * The person's list as it was last read, for every list on the page: kept on this device for them alone (alto-ui/own-kept),
 * so it shows at once the next time, while it is read again, and never to whoever uses the browser after them.
 */
const LISTED = "pages:list";
export const lists = (() => {
  let now: { pages?: Listed[]; order?: Listed[]; failed?: string } = {};
  let finishFrame: (() => void) | undefined;
  let pending: Promise<Listed[]> | undefined;
  /** The pages still to be asked what they are, by their files: every one while it is undefined. What a dropped read didn't hear, the next asks. */
  let due: Set<string> | undefined;
  /** Whether the read under way started as one of every page, not as the one after an edit. */
  let everyone = false;
  let moving = new Set<string>();
  /** A list was asked for, and what it brought went with a sign-out: it is read again once somebody is there. */
  let asked = false;
  let lost = false;
  const showing = new Set<() => void>();
  const show = (next: typeof now) => {
    now = next;
    for (const fn of showing) fn();
  };
  const reload = () => {
    if (pending && everyone) return;
    finishFrame?.();
    everyone = true;
    due = undefined;
    read();
  };
  /** Lists the files, and asks the pages that are due and those no list has had. */
  const read = () => {
    asked = true;
    const answers = new Map<string, Listed>();
    const publish = () => {
      if (pending !== reading || !now.pages || !answers.size) return;
      const pages = now.pages.map((p) => {
        const reply = p.file.actor && answers.get(p.file.actor);
        if (!reply) return p;
        if (!reply.byName) return reply;
        return p.byName ? { ...p, byName: reply.byName } : p;
      });
      answers.clear();
      show({ ...now, pages });
    };
    const frame = listFrame(publish);
    finishFrame = () => {
      frame.stop();
      publish();
    };
    const reading = listPages(
      () => new Map(now.pages?.filter((p) => p.file.actor && due?.has(p.file.actor) === false).map((p) => [p.file.actor, p])),
      (files) => {
        if (pending !== reading) return;
        due = new Set(files.flatMap((p) => (p.byName === "waiting" ? [p.file.actor!] : [])));
        const pages = asLast(files, now.pages);
        // Read again before the last read was done, as an edit has it: the rows stay where they are held.
        const held = new Map(now.order?.map((p) => [p.file.actor, p]));
        const order = now.order ? inOrder(files.map((p) => ({ ...((p.file.actor && held.get(p.file.actor)) || p), file: p.file }))) : pages;
        show({ pages, order });
        return pages;
      },
      (page) => {
        if (pending !== reading) return;
        due?.delete(page.file.actor!);
        answers.set(page.file.actor!, page);
        frame.soon();
      },
    );
    pending = reading;
    reading.then(
      (asked) => {
        if (pending !== reading) return;
        pending = undefined;
        frame.stop();
        finishFrame = undefined;
        const pages = asLast(asked, now.pages);
        own.keep(LISTED, pages);
        show({ pages });
      },
      (e: unknown) => {
        if (pending !== reading) return;
        pending = undefined;
        frame.stop();
        finishFrame = undefined;
        const pages = now.pages?.map((p) => p.byName === "waiting" ? { ...p, byName: "unavailable" as const } : p);
        show({ pages, failed: errorText(e) });
      },
    );
  };
  /** After an edit a page took, only that page is asked again, with those still due. */
  const changed = (actor?: string, edit?: Pick<Edit, "parent" | "pinned"> | null) => {
    finishFrame?.();
    if (!pending) everyone = !due;
    pending = undefined;
    if (actor && edit !== undefined && now.pages) {
      const after = (list: Listed[]) => (edit === null ? list.filter((p) => p.file.actor !== actor) : list.map((p) => (p.file.actor === actor ? edited(p, edit) : p)));
      const pages = after(now.pages);
      if (!now.order) own.keep(LISTED, pages);
      show({ pages, order: now.order && after(now.order) });
    }
    if (!actor || !edit) return reload();
    due?.add(actor);
    read();
  };
  async function update(page: Listed, edit: Pick<Edit, "parent" | "pinned"> | null, send: () => Promise<unknown>) {
    const actor = page.file.actor!;
    const current = moving;
    if (edit?.parent !== undefined) {
      if (!canMove(now.pages, page, edit.parent, current)) throw new Error("The page list changed or a move is still in progress. Choose a parent again.");
      current.add(actor);
    }
    try {
      await send();
      if (current === moving) changed(actor, edit);
    } finally {
      if (edit?.parent !== undefined) current.delete(actor);
    }
  }
  const own = ownKept({
    left() {
      pending = undefined;
      due = undefined;
      moving = new Set();
      lost = asked;
      finishFrame?.();
      finishFrame = undefined;
      show({});
    },
    known(before, had) {
      // Each time: after a sign-out nobody is there first, and then who signs in.
      if (lost) changed();
      // Read already, before it was known whose it is: that is the later one, with a page that couldn't be asked as they had it before.
      if (had.has(LISTED)) {
        const read = had.get(LISTED) as Listed[];
        const was = before<unknown>(LISTED);
        const pages = asLast(read, whole(was) ? was : undefined);
        own.keep(LISTED, pages);
        if (now.pages === read) show({ pages });
        else if (now.order && now.pages) show({ ...now, pages: asLast(now.pages, pages) });
        return;
      }
      const kept = own.kept<unknown>(LISTED);
      if (whole(kept) && (!now.pages || now.order)) show({ ...now, pages: now.pages ? asLast(now.pages, kept) : kept });
    },
  });
  try {
    // Before Dec 28, 2026 it was kept for whoever came next.
    localStorage.removeItem("pages.list");
  } catch {
    // Storage blocked: nothing was kept.
  }
  return { now: () => now, on: (fn: () => void) => (showing.add(fn), () => void showing.delete(fn)), reload, update };
})();
/** A list as it is kept: each page with its file. */
const whole = (list: unknown): list is Listed[] => Array.isArray(list) && list.every((p) => typeof p?.file?.address === "string");
/** A page's row after an edit the page took. */
const edited = (p: Listed, edit: Pick<Edit, "parent" | "pinned">): Listed => ({ ...p, ...edit, ...(p.byName && { said: { ...p.said, ...edit } }) });
/**
 * A read's pages in a list's order, the early names too: pinned first, then the one opened or changed last. One that couldn't be asked is as
 * `last` had it, with its file as it is now: a slow page keeps its icon, its pin and its place. Only one no list has had yet is
 * by its file's name, and stays one that wasn't asked. It keeps what an edit said of it.
 */
function asLast(read: Listed[], last: Listed[] | undefined): Listed[] {
  const had = new Map(last?.map((l) => [l.file.actor, l]));
  const pages = read.map((p): Listed => {
    const was = p.byName ? had.get(p.file.actor) : undefined;
    if (!was) return p;
    return edited({ ...(was.byName ? p : was), file: p.file }, { ...was.said, ...p.said });
  });
  return inOrder(pages);
}
function inOrder(pages: Listed[]): Listed[] {
  const at = (p: Listed) => p.file.openedAt ?? p.file.updatedAt ?? 0;
  return pages.sort((a, b) => Number(b.pinned) - Number(a.pinned) || at(b) - at(a) || a.title.localeCompare(b.title));
}
/**
 * The person's pages, each asked what it is, but for those `known` has the row of. `ready` returns their display order, and `settled` hears of
 * each page as it answers, or won't. The list waits for each page and is read once at a time, so each has only so long
 * (alto-ui/in-time).
 */
async function listPages(known: () => Map<string | undefined, Listed>, ready: (names: Listed[]) => Listed[] | undefined, settled: (page: Listed) => void): Promise<Listed[]> {
  const files = await alto.files.list();
  const had = known();
  const names = files.map((file): Listed => {
    const was = had.get(file.actor);
    return was ? { ...was, file } : { file, title: file.name, icon: "", pinned: false, parent: "", ...(file.actor && { byName: "waiting" as const }) };
  });
  const rows = ready(names);
  if (!rows) return [];
  await Promise.all(
    visibleFirst(names, rows).map(async (i) => {
      const file = files[i]!;
      if (!file.actor || names[i]!.byName !== "waiting") return;
      // One that can't be asked, or doesn't answer, is still listed (asLast).
      try {
        // Its own title, as its bar has it: one with none is Untitled there, whatever its file is called.
        names[i] = { file, ...(await inTime(alto.liveWorkers.open(file.actor).then((worker) => worker.call<About>("about")))) };
      } catch {
        names[i] = { ...names[i]!, byName: "unavailable" };
      }
      settled(names[i]!);
    }),
  );
  return names;
}
