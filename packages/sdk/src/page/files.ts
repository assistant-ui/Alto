import { CloudError } from "./cloud-error.ts";
import { ask, PERSON_MS } from "./shell-ask.ts";

/** Something outside the app to link to (alto.files.links()): its name and a link that opens it, never what is in it. */
export interface Linkable {
  kind: "file" | "app" | "chat";
  name: string;
  url: string;
  /** The app it is in, or the app itself. `ext`: a file's, its app's alto.extension, never part of the name. `icon`: an app's, a data: URL. */
  app: { did: string; name: string; ext?: string; icon?: string };
}

/** One file in alto.files.all(): where it is and what it is, never its data. */
export interface IndexedFile {
  key: string;
  title: string;
  /** `ext`: the app's alto.extension, shown after the name; never part of it. */
  app: { did: string; name: string; icon?: string; ext?: string };
  /** "device", "cloud" or a host's name. */
  host: string;
  hostLabel: string;
  /** Where it is stored, in words. */
  location: string;
  size?: number;
  /** When it was last opened on this device. */
  at?: number;
  shared?: true;
  /** A workspace: how many files it names. */
  workspace?: number;
  /** Its app isn't on this device yet: opening the file gets it. */
  install?: true;
  /** Open to the web (alto.requestOpenWeb()); the Files app closes it with alto.files.closeOpenWeb(key). */
  openWeb?: true;
  /** The user's role in it, when its host says. The owner renames, moves, shares and deletes it. */
  role?: "owner" | "editor" | "viewer";
  /** The folder it is in on its host, by id; at the top when absent. */
  folder?: string;
  /** Its address, for whoever may open it: <host>/<owner's handle>/<folders>/<name>.<ext>. */
  url?: string;
  /**
   * The forks of its app that the user made on this device, which it can be forked into (alto.files.fork(key, { into: did })). Only on a
   * file its owner can fork. Absent when there is none.
   */
  forks?: { did: string; name: string }[];
}

/**
 * One of this app's own files (alto.files.list(), alto.files.recent()): what it is and where, never its data. Open
 * it with alto.files.open(file.address).
 */
export interface AppFile {
  name: string;
  /** Its folder's path on its host ("Work/Plans"); "" at the top, and for a file someone shared with the person. */
  folder: string;
  /** Where it is, as people read it: "Alto cloud", "This device" or a host's name. */
  host: string;
  /** When it last changed (ms), to the minute, when its host keeps that (the Alto cloud does). */
  updatedAt?: number;
  /** When the person last opened it on this device (ms). */
  openedAt?: number;
  /** Someone besides its owner is in it, it is someone else's, or it is shared by link. */
  shared: boolean;
  /**
   * Its address (https://<host>/<owner's handle>/<folders>/<name>.<ext>), which changes when it is renamed or moved;
   * or a stand-in, which is no link and works only in this app's alto.files calls: for a file without an address yet (on
   * another host, or on this device), and for one whose address this page already got as another file's.
   */
  address: string;
  /**
   * For a file on a host: its LiveWorker's id, for alto.liveWorkers.open(), so the app's own start page
   * (`"alto": { "startPage": true }`) can show what is in it. Missing for a file on this device.
   */
  actor?: string;
}

/** A folder on a host (alto.files.all()). `parent` is "" at the top. */
export interface IndexedFolder {
  id: string;
  host: string;
  name: string;
  parent: string;
  /** The color and icon the person gave it, by their names in Alto. */
  color?: string;
  icon?: string;
}

/**
 * alto.files.all(): every host (this device first), every file and the hosts' folders. A host with `folders`
 * keeps folders and names; one with `trash` moves a deleted file to Trash.
 */
export interface FileIndex {
  hosts: { id: string; label: string; folders?: true; trash?: true }[];
  files: IndexedFile[];
  folders: IndexedFolder[];
}

/** A file in Trash (alto.files.trash()): deleted for good at `purgeAt`. */
export interface TrashedFile {
  key: string;
  title: string;
  app: { did: string; name: string; icon?: string };
  host: string;
  deleted: number;
  purgeAt: number;
}

/**
 * The file this frame runs: one instance of the app. Local live files of one
 * app share its origin's storage, so keep each one's data under its id.
 * The primary live file (the app's first) owns what the origin held before
 * live files existed. A cloud live file is a LiveWorker someone shared: open it with
 * alto.liveWorkers.open(liveFile.actor).
 */
export interface LiveFile {
  id: string;
  kind: "local" | "cloud";
  primary: boolean;
  /** A cloud live file: its LiveWorker's id (the wire name is still `actor`). */
  actor?: string;
  /** A workspace (alto.multiple): the LiveWorkers it names, on any hosts. Open each and merge them. */
  actors?: string[];
  title?: string;
  /**
   * It isn't made yet and begins in this page: the app makes its LiveWorker at the first change to it. "account":
   * somebody is signed in, so it can be made now.
   */
  unmade?: true | "account";
  /** A draft made without an account: Alto may delete it under its page, which then keeps what it has. */
  guest?: true;
}

/** Library only: a file from the person's computer, put on `host` in `folder` under the id `upload` (alto.files.openInApp). */
export interface FileUpload {
  upload: string;
  file: File;
  host: string;
  folder: string;
}

/**
 * alto.files.open(): the shell's file picker. This app's files on every host the user is signed in to, and New (on
 * the host the user picks). Resolves to what the user picked or made, or null when they cancelled. Apps with
 * alto.multiple may ask for several; the shell saves them as a workspace. `kind`: one of the app's LiveWorker
 * classes; the sheet lists and makes only files of it. Each file shows the name its LiveWorker's title() method
 * gives, when it has one. In a tab without a file the one picked or made takes its place: the page starts again on it,
 * so go on from alto.liveFile() there. The same goes for a file opened by its address.
 *
 * alto.files.open(address): opens one of this app's own files (an `address` from alto.files.list() or recent())
 * in its own tab, as App info does, once the shell finds it among this app's files the person can reach. Rejects
 * with CloudError "no-file" for any other address: another app's file, one they can't reach, or nothing; and with
 * "unreachable" when it may be on a host that doesn't answer now.
 */
export function openFiles(address: string): Promise<void>;
export function openFiles(options?: { multiple?: boolean; kind?: string }): Promise<{ ids: string[]; workspace?: string } | null>;
export async function openFiles(arg: string | { multiple?: boolean; kind?: string } = {}): Promise<{ ids: string[]; workspace?: string } | null | void> {
  if (typeof arg === "string") {
    await ask("alto:files-open-address", { address: arg }, 60_000);
    return;
  }
  const { multiple = false, kind } = arg;
  try {
    // The user takes their time: no timeout to speak of.
    return await ask("alto:files-open", { multiple, ...(kind ? { kind } : {}) }, 24 * 3600_000);
  } catch (e) {
    if (e instanceof CloudError && e.code === "cancelled") return null;
    throw e;
  }
}

/**
 * The Files app and Library only. Opens a file alto.files.all() listed in its own app, in a tab, or does what else all()
 * gave a key for; what it answers then is that key's (an empty record for an open).
 * Library alone: an upload answers the new file's key in all(), and "uploading:<id>" how much of it is up, from 0 to 1.
 */
export function openInApp(upload: FileUpload): Promise<{ key: string }>;
export function openInApp(key: `uploading:${string}`): Promise<{ share: number }>;
export function openInApp(key: string): Promise<object>;
export function openInApp(key: string | FileUpload): Promise<object> {
  return ask("alto:files-open-in", { key }, PERSON_MS);
}
