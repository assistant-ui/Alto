// The page's title and its file's name are one name, whichever of the two the person changes. Alto takes a title for the
// name by itself (alto.setTitle) only until a person names the file, as its New file dialog has them do; from then on
// the two are kept in step here, on the owner's page: a page with no title takes the name, a file renamed in Alto
// retitles its page, and a new title renames the file. What one of the owner's devices knows of the two, all know
// (Named, in the file): a name a page gave the file, from words still being typed on another, never comes back as a rename.
import { alto, CloudError } from "@alto-os/sdk";
import { errorText } from "alto-ui/error-text";
import { useEffect, useRef } from "react";
import { GIVING, sameNamed, type Named, type Seen } from "../shared/named";

/** A name without the number Alto gives a taken one: "Plan" of "Plan (2)". */
const bare = (name: string) => name.replace(/ \(\d+\)$/, "");
/** Whether the file is called something: a new one is called what its app is, or Untitled. */
const called = (name: string | undefined, app: string): name is string => !!name && ![app, "Untitled"].includes(bare(name));
/** A title as a file can be called: one line, no slashes, at most 120 characters. */
const filed = (title: string) => title.replace(/[/\\]/g, "-").replace(/\s+/g, " ").trim().slice(0, 120).trim();

/**
 * `mine`: the person owns the file, and it is no page shown inside another. `typing`: they are at the title now, and
 * nothing changes under them. `app`: what the app is called, which a file nobody named is too. `named`: the two as they
 * last were together, and `keep` says how they are now: refused (false) where the file has them otherwise than this page saw.
 */
export function useNamed(given: { file: string; title: string; mine: boolean; typing: boolean; app: string; named?: Named; keep: (now: Named, seen: Seen) => Promise<boolean>; say: (text: string, problem?: boolean) => void }): void {
  const { file, title, mine, typing, app } = given;
  const now = useRef(given);
  now.current = given;
  /** Alto's answer to the last title it was told, which may have named the file: the name is read after it. */
  const told = useRef<Promise<unknown>>(undefined);
  /** One look at a time, each after the last. */
  const looks = useRef<Promise<unknown>>(Promise.resolve());

  useEffect(() => {
    if (title) told.current = alto.setTitle(title).catch(() => {});
  }, [title]);

  useEffect(() => {
    if (!mine || !app) return;
    let gone = false;
    async function look(tries = 0): Promise<unknown> {
      await told.current;
      const before = now.current.named;
      const found = (await alto.files.list()).find((f) => f.actor === file);
      const { title, typing, named: was, keep, say } = now.current;
      if (gone || typing || !found || !called(found.name, app)) return;
      // Another page's name came while the files were read: this list may be from before it.
      if (!sameNamed(was, before)) return tries < 5 ? look(tries + 1) : undefined;
      const { name } = found;
      const wanted = filed(title);
      // The page takes the file's name for its title, in one step and only over the title seen here: the list of files is
      // fresh where this page may not have heard the last title yet.
      const take = () => keep({ name, title: name }, { named: was, title });
      if (!wanted) return take();
      // A name nobody gave it is the page's own title, or Alto's number after it.
      const renamed = !!(found as { named?: true }).named && !!was && name !== was.name && !was.giving?.includes(name);
      const retitled = !!was && title !== was.title;
      if (name !== wanted && renamed && !retitled) return take();
      if (name !== wanted && retitled && !renamed) {
        const giving = { ...was, giving: [...(was.giving ?? []).filter((n) => n !== wanted), wanted].slice(-GIVING) };
        if (!(await keep(giving, { named: was }))) return;
        try {
          return await keep({ name: await alto.files.rename(found.address, wanted, { from: name }), title }, { named: giving });
        } catch (e) {
          // Renamed meanwhile, or no answer came, though it may be done: the name stays among those given, and the next look goes on.
          if (!(e instanceof CloudError && ["name-taken", "bad-name"].includes(e.code))) return;
          // Alto numbered it because the name is taken: that is as near as the two come.
          if (bare(name) !== wanted) say(`${errorText(e)} The file is still called "${name}".`, true);
          return keep({ name, title }, { named: giving });
        }
      }
      // They are the same, or both were changed: each stays as somebody wrote it, until one changes again.
      if (!was || was.giving !== undefined || name !== was.name || title !== was.title) await keep({ name, title }, { named: was });
    }
    const start = () => (looks.current = looks.current.then(() => look()).catch(() => {}));
    // Once the title has stood still: an agent, or someone else on the page, may be writing it.
    const still = typing ? undefined : setTimeout(start, 500);
    // The file is renamed outside this frame: the person comes back to it by the keys, or first with the pointer.
    const back = () => void (document.visibilityState === "visible" && start());
    const over = () => void (document.hasFocus() || start());
    addEventListener("focus", back);
    document.addEventListener("visibilitychange", back);
    document.documentElement.addEventListener("pointerenter", over);
    return () => {
      gone = true;
      clearTimeout(still);
      removeEventListener("focus", back);
      document.removeEventListener("visibilitychange", back);
      document.documentElement.removeEventListener("pointerenter", over);
    };
  }, [file, title, mine, typing, app]);

  // A new file's name is there from the start, with nothing to wait for: its page never stands as Untitled.
  useEffect(() => {
    if (!mine || !app || title) return;
    void alto.liveFile().then((f) => {
      const name = f?.title;
      const { title, typing, named, keep } = now.current;
      if (!called(name, app) || title || typing) return;
      void keep({ name, title: name.slice(0, 120) }, { named, title }).catch(() => {});
    }, () => {});
    // Only as the page opens: later this is the name it had then.
  }, [file, mine, !app]);
}
