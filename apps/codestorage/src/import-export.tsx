import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "alto-ui";
import { keptForm } from "../../../packages/protocol/src/file-names";
import { filesFromPick, filesFromZip, nameFrom } from "./importer";
import { type Entry } from "../shared/git";
import { beside, same } from "../shared/versions";
import { showMarks } from "alto-ui/hidden-marks";
import { named } from "alto-ui/named";
import { changedSince, changes, draftSoon, message, put, setMessage } from "./changes";
import { slugOf } from "./clone-view";
import { baseName, committed, head, oidAt, parentDir, show } from "./committed";
import { go, inCode } from "./navigation";
import { render } from "./render";
import { NEW_NAME, rename } from "./repo-name";
import { repo } from "./repository";
import { fail, say } from "./say";
import { type Answer, meta, redraw, samePerson, setAsking } from "./state";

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

export function download(name: string, bytes: Uint8Array) {
  const url = URL.createObjectURL(new Blob([bytes as Uint8Array<ArrayBuffer>], { type: "application/octet-stream" }));
  Object.assign(document.createElement("a"), { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/** Asks whether an upload replaces `paths`, files with changes not committed yet, goes beside them, or doesn't happen. */
function ask(paths: string[]): Promise<Answer> {
  return new Promise((resolve) => {
    setAsking({
      paths,
      answer: (a) => {
        setAsking(undefined);
        redraw();
        resolve(a);
      },
    });
    redraw();
  });
}

/** `p` renamed "name (copy).ext", or "(copy 2)" and on, to a path nothing has: no committed file, change or upload. */
async function copyPath(p: string, taken: Map<string, Uint8Array>): Promise<string> {
  const there = await committed(parentDir(p));
  return beside(p, "copy", { has: (next) => taken.has(next) || changes.get(next) != null || there.has(baseName(next)) });
}

/** Where the uploaded `p` goes in `into`: each file or folder on it under the name the repository has, the uploaded form first, then the composed one, then any other; a new one composed. */
async function placeOf(p: string, into: string): Promise<string> {
  const names = p.split("/");
  let at = into;
  for (const [i, name] of names.entries()) {
    const kept = keptForm(name);
    const there = /[^\0-\x7f]/.test(name) ? await committed(at) : undefined;
    const fits = (e?: Entry) => e?.type === (i < names.length - 1 ? "tree" : "blob");
    const had = there && (fits(there.get(name)) ? name : fits(there.get(kept)) ? kept : [...there.values()].find((e) => fits(e) && keptForm(e.name) === kept)?.name);
    at = `${at ? `${at}/` : ""}${had ?? kept}`;
  }
  return at;
}

/** Stages files uploaded on a page drawn from the commit `from`; a file with changes not committed yet is replaced only once the person says so. False: cancelled. */
async function stageFiles(from: string | undefined, reading: Promise<Map<string, Uint8Array>>, into: string, label: string): Promise<boolean> {
  const still = samePerson();
  const files = await reading;
  if (!files.size) {
    say("There were no files to add.");
    return false;
  }
  let placed = await Promise.all([...files].map(async ([p, data]) => ({ p, to: await placeOf(p, into), data })));
  // Those that would be one file keep the names they came with: their own, and where their folders' differ too, those as well.
  for (const own of [(p: string, to: string) => to.slice(0, to.lastIndexOf("/") + 1) + baseName(p), (p: string) => (into ? `${into}/${p}` : p)]) {
    const count = new Map<string, number>();
    for (const { to } of placed) count.set(to, (count.get(to) ?? 0) + 1);
    placed = placed.map((f) => (count.get(f.to) === 1 ? f : { ...f, to: own(f.p, f.to) }));
  }
  const at = new Map(placed.map(({ to, data }) => [to, data]));
  const seen = new Map(changes);
  const clash = [...at].filter(([p, data]) => {
    const had = changes.get(p);
    return had != null && !same(had, data);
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
  /** Where an upload is that went beside what another window or device changed meanwhile, which nobody was asked about: by its path, that one's. */
  const besides = new Map<string, string>();
  const was = new Map<string, string | null>();
  for (;;) {
    // All of them or none: a folder that can't be read throws before the first is staged.
    await Promise.all([...at.keys()].map(async (p) => was.set(p, await oidAt(from, p))));
    const later = [...at].filter(([p, data]) => changes.get(p) != null && changedSince(p, seen.get(p)) && !same(changes.get(p), data));
    if (!later.length) break;
    for (const [p, data] of later) {
      const theirs = besides.get(p) ?? p;
      at.delete(p);
      besides.delete(p);
      const to = await copyPath(theirs, at);
      at.set(to, data);
      besides.set(to, theirs);
    }
  }
  if (!still()) return false;
  for (const [p, data] of at) put(p, data, was.get(p) ?? null);
  if (!message) setMessage(label);
  draftSoon();
  const [first, more] = besides;
  if (more) say(`${named([...besides.values()].map(baseName))} were changed in another window meanwhile, so the uploads are beside them, named "(copy)".`, 0);
  else if (first) say(`${baseName(first[1])} was changed in another window meanwhile, so the upload is beside it as ${baseName(first[0])}.`, 0);
  else say(`${files.size} ${files.size === 1 ? "file" : "files"} ready to commit.`);
  await go(() => inCode(into));
  return true;
}

/** A repository named "New repository" takes the name of what was imported into it. */
async function nameAfter(fileName: string) {
  const name = nameFrom(fileName);
  if (meta.name === NEW_NAME && name) await rename(name);
}

export const imports = {
  async zip(at: string | undefined, into = "") {
    const [file] = await pick({ accept: ".zip,application/zip" });
    if (!file) return;
    try {
      if (await stageFiles(at, file.arrayBuffer().then((bytes) => filesFromZip(new Uint8Array(bytes))), into, `Import ${file.name}`)) await nameAfter(file.name);
    } catch (e) {
      fail(e);
    }
  },
  async folder(at: string | undefined, into = "") {
    const files = await pick({ folder: true, multiple: true });
    if (!files.length) return;
    const top = (files[0]!.webkitRelativePath || files[0]!.name).split("/")[0]!;
    try {
      // Into an empty repository the folder is the project; into a folder of one, it keeps its name.
      if ((await stageFiles(at, filesFromPick(files, { keepTop: !!head }), into, `Import ${top}`)) && !head) await nameAfter(top);
    } catch (e) {
      fail(e);
    }
  },
  async files(at: string | undefined, into = "") {
    const files = await pick({ multiple: true });
    if (!files.length) return;
    try {
      await stageFiles(at, filesFromPick(files, { keepTop: true }), into, files.length === 1 ? `Add ${files[0]!.name}` : `Add ${files.length} files`);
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
      await show(await repo.defaultBranch());
      await nameAfter(file.name);
      const n = (await repo.branches()).length;
      say(`Imported ${n} ${n === 1 ? "branch" : "branches"} with their history.`);
      await render();
    } catch (e) {
      fail(e);
    }
  },
};

export async function downloadBundle() {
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

/** Before an upload replaces files with changes not committed yet: replace them, keep both, or upload nothing. */
export function UploadAsk({ paths, answer }: { paths: string[]; answer: (a: Answer) => void }) {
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
