// Alto's own question before a file is deleted, in one place: what Delete does to each file (files/trash/actions.ts deleteKind), in
// words. The start page asks it of the files selected there (src/apps/start/start-pane.tsx). The shell asks it when an app
// deletes a file (alto.files.delete: the Files app any file, another app one of its own; src/files/library.ts), so no
// app has to know, or guess, whether Delete trashes a file, deletes it for good or only takes it off the person's list.

import { deleteKind } from "./actions";
import { promptQueue } from "../../lib/prompt-queue";
import { shownName } from "../../lib/shown-name";
import { DEVICE } from "../location";
import type { HomeFile } from "../listing/entries";
import { type Question } from "../../components/file-name";

/**
 * What Delete asks first, by what it does to each file: the Alto cloud keeps a Trash, anywhere else it is for good,
 * and someone else's file only leaves the person's own.
 */
export function deleteAsk(files: readonly HomeFile[]): Question {
  const kinds = files.map(deleteKind);
  const one = files.length === 1;
  const what = one ? files[0]!.title : `${files.length} files`;
  const names = files.map((f) => f.title);
  if (kinds.every((k) => k === "remove")) return { names, title: `Remove ${what}?`, text: one ? "It leaves your files and stays with its owner." : "They leave your files and stay with their owners.", action: "Remove" };
  if (kinds.every((k) => k === "trash")) {
    return { names, title: `Move ${what} to Trash?`, text: `${one ? "It's" : "They're"} deleted for good after 30 days. Until then ${one ? "it's" : "they're"} in Trash, and nobody can open ${one ? "it" : "them"}.`, action: "Move to Trash" };
  }
  // Deleted for good, or a mix: a sentence for each kind there is, counted when they're mixed. A file on this device has
  // nobody else in it; one on a host does.
  // Nobody else has a draft made without an account either.
  const here = files.map((f) => f.host === DEVICE);
  if (files.every((f) => f.liveFile?.guest)) return { names, title: `Delete ${what}?`, text: `${one ? "It's" : "They're"} deleted for good. This can't be undone.`, action: "Delete" };
  const count = (k: string, device?: boolean) => kinds.filter((x, i) => x === k && (device === undefined || here[i] === device)).length;
  const [trash, gone, local, left] = [count("trash"), count("delete", false), count("delete", true), count("remove")];
  const who = (n: number) => (n === files.length ? (one ? "It" : "They") : String(n));
  const verb = (n: number, single: string, plural: string) => (n === 1 ? single : plural);
  const text = [
    trash && `${who(trash)} ${verb(trash, "goes", "go")} to Trash, where nobody can open ${verb(trash, "it", "them")}, and ${verb(trash, "is", "are")} deleted for good after 30 days.`,
    gone && `${who(gone)} ${verb(gone, "is", "are")} deleted for good now, for everyone who has access.`,
    local && `${who(local)} ${verb(local, "is", "are")} deleted from this device for good.`,
    left && `${who(left)} ${verb(left, "leaves", "leave")} your files and ${verb(left, "stays", "stay")} with ${verb(left, "its", "their")} owner.`,
    (gone || local) && "This can't be undone.",
  ];
  return { names, title: `Delete ${what}?`, text: text.filter(Boolean).join(" "), action: "Delete" };
}

/** A file in a folder that is deleted, in the list of its question. `inside`: the folder in that one it is in. */
export interface InFolder {
  key: string;
  title: string;
  app: HomeFile["app"];
  inside?: string;
}

/** What a folder's Delete asks first, when it isn't empty: with its files, each ticked to go with it (`files`), or with only empty folders in it. `to`: where the files that stay move. */
export const folderAsk = (name: string, files: InFolder[], folders: number, to: string): Pick<DeletePrompt, keyof Question | "files"> =>
  files.length
    ? { names: [name], title: `Delete ${name}?`, text: `Ticked files go to Trash and are deleted for good after 30 days. The others move to ${to}.`, action: "Delete folder", files }
    : { names: [name], title: `Delete ${name}?`, text: `${folders === 1 ? "The empty folder in it goes" : `The ${folders} empty folders in it go`} too.`, action: "Delete folder" };

/** What Leave asks first, here and in the Share sheet (files/sharing/share-sheet.tsx). */
export const leaveAsk = (title: string): Question => ({
  names: [title],
  title: title ? `Leave ${title}?` : "Leave this file?",
  text: "You lose access to it. To come back, the owner adds you again or sends you its link.",
  action: "Leave",
});

/**
 * What the question said, sent with the delete (files/library.ts): what Delete does to the file and, for one on this
 * device, when it was last opened. When that's no longer so (shared or unshared meanwhile, or a new file took its id),
 * nothing is deleted and the shell says why.
 */
export const deleteGuards = (f: HomeFile) => ({ expect: deleteKind(f), ...(f.at !== undefined ? { at: f.at } : {}) });

/** The app that asks, as every question an app raises names it (PermissionPrompts): its name, icon and checked author. */
export interface Asker {
  appName: string;
  icon?: string;
  appKey: string;
  /** Who the app is by, as Alto checked it (publisher.ts authorLine). */
  publisher: string;
}

/** The question on screen for an app's delete, or for Browse's Leave and Remove app (PermissionPrompts shows it). With nobody who asks, it is Alto's own (askSure). */
export interface DeletePrompt extends Partial<Asker> {
  id: number;
  title: string;
  text: string;
  names?: Question["names"];
  action: string;
  /** When it is done without an answer (ms): the question counts down to it. */
  by?: number;
  /** It is done as well where nobody can answer it (prompt-kinds.ts refuse): only for a sign-out, which nothing but the person's Cancel stops. */
  goesOn?: true;
  /** The files in a folder that is deleted: `ticked` in the answer has the keys of those that go with it. */
  files?: InFolder[];
  answer: (yes: boolean, ticked?: string[]) => void;
}

const prompts = promptQueue<DeletePrompt>();
export const currentDeletePrompt = prompts.current;
export const onDeletePrompts = prompts.on;
/** The dialog's answer; dismissed is a no. */
export const answerDeletePrompt = prompts.answer;

/** Asks the person before Alto itself does something they would lose by. */
export const askSure = async (question: Pick<DeletePrompt, keyof Question | "by" | "goesOn">): Promise<boolean> => (await prompts.ask(question))[0];

/** Asks the person `question` for the app `by`, and waits for their answer. */
export async function askGone({ title, text, names, action }: Pick<DeletePrompt, keyof Question>, { did, ...by }: Asker & { did: string }): Promise<boolean> {
  const [yes] = await prompts.ask({ title, text, names, action, ...by, appName: shownName(by.appName, did) });
  return yes;
}

/** Asks folderAsk's question, for the app `by` or as Alto's own: the keys of the files that go with the folder, or undefined for a no. */
export async function askFolderGone(question: Pick<DeletePrompt, keyof Question | "files">, by?: Asker & { did: string }): Promise<string[] | undefined> {
  const { did, ...asker } = by ?? {};
  const [yes, ticked = []] = await prompts.ask({ ...question, ...asker, ...(by && { appName: shownName(by.appName, did!) }) });
  return yes ? ticked : undefined;
}
