import { alto } from "@alto-os/sdk";
import { errorText } from "alto-ui/error-text";
import { inTime, listFrame, visibleFirst } from "alto-ui/in-time";
import { ownKept } from "alto-ui/own-kept";
import { useMemo, useState } from "react";
import type { About } from "../backend/src/host";
import type { Edit } from "../shared/doc";
import { canMove, keptOrder, type Listed } from "./page-tree";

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
  /** Only another reload can share a reload's file lookup. */
  let reloading = false;
  let moving = new Set<string>();
  /** If anyone requested the list, read it again when the next account is known. */
  let asked = false;
  let lost = false;
  const showing = new Set<() => void>();
  const show = (next: typeof now) => {
    now = next;
    for (const fn of showing) fn();
  };
  const recheckShown = () => {
    const shown = now.order ?? now.pages;
    const pages = now.pages && recheck(now.pages, due);
    if (pages !== now.pages) show({ pages, order: shown });
    return shown;
  };
  const reload = () => {
    // Once pages have been asked, even a reply still on its way can predate a move.
    if (pending && reloading && !due) return;
    pending = undefined;
    finishFrame?.();
    reloading = true;
    due = undefined;
    recheckShown();
    read();
  };
  /** Keep the rows in place on return, with new ones last. The next normal read sorts by recency again. */
  const refresh = () => {
    finishFrame?.();
    reloading = false;
    const shown = recheckShown();
    read(shown && new Map(shown.map((p, i) => [p.file.actor ?? p.file.address, i])));
  };
  /** Lists the files, and asks the pages that are due, new or changed. */
  const read = (places?: Map<string, number>) => {
    asked = true;
    if (lost && !own.who()) return;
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
        const pages = asLast(files, now.pages, places);
        // Read again before the last read was done, as an edit has it: the rows stay where they are held.
        const held = new Map(now.order?.map((p) => [p.file.actor, p]));
        const order = now.order
          ? inOrder(
              files.map((p) => ({
                ...((p.file.actor && held.get(p.file.actor)) || p),
                file: p.file,
              })),
              places,
            )
          : pages;
        show({ pages, order });
        return pages;
      },
      (page) => {
        if (pending !== reading) return;
        if (!page.byName) due?.delete(page.file.actor!);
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
        const pages = asLast(asked, now.pages, places);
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
    reloading = false;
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
      lost = true;
      finishFrame?.();
      finishFrame = undefined;
      show({});
    },
    known(before, had) {
      // Each time: after a sign-out nobody is there first, and then who signs in.
      if (lost && asked) changed();
      // Read already, before it was known whose it is: that is the later one, with a page that couldn't be asked as they had it before.
      if (had.has(LISTED)) {
        const read = had.get(LISTED) as Listed[];
        const pages = asLast(read, fromKept(before<unknown>(LISTED)));
        own.keep(LISTED, pages);
        if (now.pages === read) show({ pages });
        else if (now.order && now.pages) show({ ...now, pages: asLast(now.pages, pages) });
        return;
      }
      const kept = fromKept(own.kept<unknown>(LISTED));
      if (kept && (!now.pages || now.order))
        show({ ...now, pages: now.pages ? asLast(now.pages, kept) : kept });
    },
  });
  try {
    // Before Dec 28, 2026 it was kept for whoever came next.
    localStorage.removeItem("pages.list");
  } catch {
    // Storage blocked: nothing was kept.
  }
  return {
    now: () => now,
    on: (fn: () => void) => (showing.add(fn), () => void showing.delete(fn)),
    reload,
    refresh,
    update,
  };
})();
/** A file's date can stand for a minute of writes. Only a request made after that minute could have seen them all. */
const answeredAfterMinute = (p: Listed) =>
  p.file.updatedAt !== undefined &&
  p.askedAt !== undefined &&
  p.askedAt >= p.file.updatedAt + 60_000;
/** When the parent needs checking again, remember if the page confirmed its title, even one equal to its file name. */
const unchecked = (p: Listed, said?: Listed["said"]) => ({
  askedAt: undefined,
  answeredBefore: p.askedAt !== undefined || p.answeredBefore,
  said,
});
/** Keep the row in place while we ask again, but its parent may have changed since the last answer or edit. */
function recheck(pages: Listed[], due?: Set<string>): Listed[] {
  let next: Listed[] | undefined;
  for (const [i, p] of pages.entries()) {
    const { actor } = p.file;
    if (!actor || answeredAfterMinute(p)) continue;
    due?.add(actor);
    next ??= pages.slice();
    next[i] = { ...p, ...unchecked(p) };
  }
  return next ?? pages;
}
/** Older lists could save a changed page's file name as its title to keep More available. */
function restoreTitle(p: Listed): Listed {
  if (!p.file.actor || p.byName || p.answeredBefore || p.askedAt !== undefined) return p;
  return p.title === p.file.name ? { ...p, byName: "unavailable", answeredBefore: true } : p;
}
/** The saved list can arrive while a page is still answering. */
const fromKept = (list: unknown) =>
  Array.isArray(list) && list.every((p) => typeof p?.file?.address === "string")
    ? recheck(list.map(restoreTitle))
    : undefined;
/** A page's row after an edit the page took. */
const edited = (p: Listed, edit: Pick<Edit, "parent" | "pinned">): Listed => ({
  ...p,
  ...edit,
  ...(!answeredAfterMinute(p) && unchecked(p, { ...p.said, ...edit })),
});
const unchanged = (a: Listed["file"], b: Listed["file"]) =>
  a.name === b.name && a.updatedAt === b.updatedAt;
/**
 * Keep the last icon and pin while a page answers. An unchanged page keeps its title too, and what an edit said of it.
 * On return, `places` holds the order the person saw. Otherwise pins come first, then the page opened or changed last.
 */
function asLast(
  read: Listed[],
  last: Listed[] | undefined,
  places?: Map<string, number>,
): Listed[] {
  const had = new Map(last?.map((l) => [l.file.actor, l]));
  const pages = read.map((p): Listed => {
    const was = p.byName ? had.get(p.file.actor) : undefined;
    // A saved list can arrive after we've already seen this change.
    if (!was || p.answeredBefore) return p;
    if (!unchanged(was.file, p.file))
      return {
        ...p,
        answeredBefore: !was.byName || was.answeredBefore,
        icon: was.icon,
        pinned: was.pinned,
        parent: was.parent,
      };
    return edited(
      { ...was, file: p.file, byName: was.byName && p.byName },
      { ...was.said, ...p.said },
    );
  });
  return inOrder(pages, places);
}
function inOrder(pages: Listed[], places?: Map<string, number>): Listed[] {
  if (places) {
    const place = (p: Listed) => places.get(p.file.actor ?? p.file.address) ?? places.size;
    return pages.sort((a, b) => place(a) - place(b));
  }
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
    if (was && unchanged(was.file, file)) return { ...was, file };
    return {
      file,
      title: file.name,
      icon: "",
      pinned: false,
      parent: "",
      ...(file.actor && { byName: "waiting" as const }),
    };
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
        const askedAt = Date.now();
        const about = await inTime(
          alto.liveWorkers.open(file.actor).then((worker) => worker.call<About>("about")),
        );
        names[i] = { file, ...about, askedAt };
      } catch {
        names[i] = { ...names[i]!, byName: "unavailable" };
      }
      settled(names[i]!);
    }),
  );
  return names;
}

/** The pages as they are now, flat, in the order a list holds them in. */
export function asShown({ pages, order }: { pages?: Listed[]; order?: Listed[] }): Listed[] | undefined {
  const current = new Map(pages?.map((p) => [p.file.address, p]));
  return order?.map((p) => current.get(p.file.address) ?? p) ?? pages;
}

/**
 * The order a list draws its pages in. `hold`: while a list to press is open, its pages stay in the order it showed them
 * first, so no row moves under a press.
 */
export function useHeldOrder({ pages, order }: { pages?: Listed[]; order?: Listed[] }, hold: boolean) {
  const [held, setHeld] = useState<Listed[]>();
  const first = order ?? pages;
  if (hold ? !held && first?.length : held) setHeld(hold ? first : undefined);
  return useMemo(() => (hold && held ? keptOrder(pages, held) : order), [pages, order, hold, held]);
}
