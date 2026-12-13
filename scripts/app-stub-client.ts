// The appos-client of a page that scripts/app-stub.mjs serves: the real one, with what would go through an appOS shell
// stood in for, since no shell is around the page. The backend is the stub server's /__appos, the file the page runs
// is the stub's LiveWorker, and the shell's chrome takes no room. Another app's page (appos.embed) and what the page
// says is selected (appos.setSelection) are kept on window.apposStub, for a check to read. Anything else that asks
// the shell fails as it does outside appOS.
import { appos, backend, LiveWorker, type LiveFile, type Selection } from "../packages/appos-client/src/index.ts";

export * from "../packages/appos-client/src/index.ts";
export { default } from "../packages/appos-client/src/index.ts";

const file: LiveFile = { id: "stub", kind: "cloud", primary: true, actor: "stub" };
const stub = { embeds: [] as { app: string; path: string }[], selection: null as Selection | null };
Object.assign(window, { apposStub: stub });

backend.fetch = async (path, init) => {
  if (typeof path !== "string") throw new TypeError("The stub's backend.fetch takes a backend path.");
  return fetch(`/__appos${path}`, init);
};
appos.liveFile = async () => file;
appos.files.open = (async () => ({ ids: [file.actor!] })) as typeof appos.files.open;
// The stub's LiveWorker takes the page's requests as its owner (app-stub.mjs), so the page holds that role, as open() says.
appos.liveWorkers.open = async (id) => Object.assign(new LiveWorker(id), { roles: ["owner" as const] });
appos.markSpace = async () => 0;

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
