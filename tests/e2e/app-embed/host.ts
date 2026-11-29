// The app that shows another app's page (app-embed.spec.ts): its page "/pane" in one slot, its "/unlisted" in another,
// and what is selected here handed over with appos.setSelection.
import { appos } from "../../../packages/appos-client/src/index";

const did = document.body.dataset.pane!;
const shown = appos.embed(document.getElementById("slot")!, did, "/pane");
appos.embed(document.getElementById("unlisted")!, did, "/unlisted");

document.getElementById("select")!.onclick = () => appos.setSelection({ address: "notes/plan.md", lines: [2, 3], text: "line two\nline three" });
document.getElementById("clear")!.onclick = () => appos.setSelection(null);
document.getElementById("remove")!.onclick = () => shown.remove();
