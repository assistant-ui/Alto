// The appos-client of a page that scripts/app-stub.mjs serves: the real one, with what would go through an appOS shell
// stood in for, since no shell is around the page. The backend is the stub server's /__appos, the file the page runs
// is the stub's LiveWorker, and the shell's chrome takes no room. Another app's page (appos.embed) and what the page
// says is selected (appos.setSelection) are kept on window.apposStub, for a check to read. Anything else that asks
// the shell fails as it does outside appOS.
import { appos, backend, LiveWorker, type LiveFile, type Selection } from "../packages/appos-client/src/index.ts";

export * from "../packages/appos-client/src/index.ts";
export { default } from "../packages/appos-client/src/index.ts";

/**
 * Whether the app has a LiveWorker (app-stub.mjs defines it): its file is then the stub's LiveWorker, else a local one.
 * ?local=<id> opens a local file of that id instead (a file kept on the device, as CodeStorage's v1 ones), and New
 * (appos.newLiveFile()) then opens the stub's LiveWorker as the new file.
 */
declare const __APPOS_STUB_ACTOR__: boolean;
const localId = new URLSearchParams(location.search).get("local");
const file: LiveFile = localId
  ? { id: localId, kind: "local", primary: true }
  : __APPOS_STUB_ACTOR__
    ? { id: "stub", kind: "cloud", primary: true, actor: "stub" }
    : { id: "stub", kind: "local", primary: true };
const stub = { embeds: [] as { app: string; path: string }[], selection: null as Selection | null };
Object.assign(window, { apposStub: stub });

backend.fetch = async (path, init) => {
  if (typeof path !== "string") throw new TypeError("The stub's backend.fetch takes a backend path.");
  return fetch(`/__appos${path}`, init);
};
appos.liveFile = async () => file;
appos.files.open = (async () => ({ ids: [file.actor ?? file.id] })) as typeof appos.files.open;
// The stub's LiveWorker takes the page's requests as its owner (app-stub.mjs), so the page holds that role, as open() says.
appos.liveWorkers.open = async (id) => Object.assign(new LiveWorker(id), { roles: ["owner" as const] });
appos.markSpace = async () => 0;
if (localId && __APPOS_STUB_ACTOR__)
  appos.newLiveFile = async () => {
    location.search = "";
    return { id: "stub", kind: "cloud" };
  };

const { embed, setSelection } = appos;
appos.embed = (slot, app, path) => {
  const shown = embed(slot, app, path);
  const entry = { app, path };
  stub.embeds.push(entry);
  return {
    remove() {
      shown.remove();
      stub.embeds = stub.embeds.filter((e) => e !== entry);
    },
  };
};
appos.setSelection = (selection) => {
  setSelection(selection);
  stub.selection = selection;
};
