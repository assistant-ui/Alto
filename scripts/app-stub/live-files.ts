import { alto, CloudError, type LiveFile } from "../../packages/sdk/src/index.ts";
import type { StubPage } from "./vite.ts";

declare const __ALTO_STUB__: StubPage;
const { className, startPage } = __ALTO_STUB__;
const hasFiles = startPage || className !== undefined;
const query = new URLSearchParams(location.search);
const opened = hasFiles ? query.get("file") : null;
const localId = query.get("local");

/** ?local=<id> follows a file moved to the stub's LiveWorker on sign-in. ?signedout keeps it on this device. */
function currentFile(): LiveFile {
  if (opened) return { id: opened, kind: "cloud", primary: false, actor: opened };
  if (localId) {
    if (className === undefined || query.has("signedout")) return { id: localId, kind: "local", primary: true };
    return { id: localId, kind: "cloud", primary: true, actor: "stub" };
  }
  if (className === undefined) return { id: "stub", kind: "local", primary: true };
  const title = query.get("name");
  return { id: "stub", kind: "cloud", primary: true, actor: "stub", ...(title && { title }) };
}

/** A file of the app in this tab, with the rest of the address (?role) as it is. "stub" is the one an app without a start page opens on. */
function go(id: string) {
  const to = new URL(location.href);
  if (id === "stub") to.searchParams.delete("file");
  else to.searchParams.set("file", id);
  location.assign(to);
}

export function installLiveFiles() {
  const file = currentFile();
  alto.liveFile = async () => (startPage && !opened && !localId ? undefined : file);
  alto.files.open = (async (address?: unknown) => {
    if (hasFiles && typeof address === "string") return go(address.split("/")[0]!);
    return startPage ? null : { ids: [file.actor ?? file.id] };
  }) as typeof alto.files.open;
  if (!hasFiles) return;

  let ownName = file.title ?? "Untitled";
  // As in Alto, the name is in the address: a rename changes it.
  const entry = (id: string, name: string) => ({ name, folder: "", host: "Alto cloud", shared: false, address: `${id}/${encodeURIComponent(name)}`, actor: id });
  alto.files.list = async () => {
    const { files } = (await (await fetch("/__alto/actors")).json()) as { files: { id: string; title: string }[] };
    // The stub's own file is in no list of the server's: an app without a start page has it first.
    return [...(startPage ? [] : [entry("stub", ownName)]), ...files.map((f) => entry(f.id, f.title))];
  };
  /** The file at an address, also one it had before, as the shell knows them. Refused where it no longer has the name `from`. */
  const fileAt = async (address: string, from?: string) => {
    const file = (await alto.files.list()).find((f) => f.actor === address.split("/")[0]);
    if (!file) throw new CloudError("no-file", "None of this app's files you can reach is at that address.");
    if (from !== undefined && from !== file.name) throw new CloudError("changed", `That file is called ${file.name} now. Nothing was done.`);
    return file.actor;
  };
  if (startPage) {
    alto.files.rename = async (address, name, { from } = {}) => {
      await fetch(`/__alto/actors/${await fileAt(address, from)}`, { method: "PUT", body: JSON.stringify({ title: name }) });
      return name;
    };
    alto.setTitle = async (title) => {
      document.title = title;
      if (opened) await fetch(`/__alto/actors/${opened}`, { method: "PUT", body: JSON.stringify({ title }) });
    };
  } else if (!opened) {
    // As Alto: a person's name for the file (?name=, or a rename) stands over the one its page gives it.
    let named = !!file.title;
    alto.files.rename = async (address, name, { from } = {}) => {
      await fileAt(address, from);
      named = true;
      return (document.title = ownName = name);
    };
    alto.setTitle = async (title) => void (document.title = named ? ownName : (ownName = title));
  }
  if (className === undefined) return;
  alto.newLiveFile = async () => {
    if (localId) {
      location.search = "";
      return { id: "stub", kind: "cloud" };
    }
    const { id } = await alto.liveWorkers.create(className);
    go(id);
    return { id, kind: "cloud" };
  };
}
