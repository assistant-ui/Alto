import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { keepPlaces } from "alto-ui/places";
import "./ds/tokens.css";
import "./ds/bundle.css";
import { Explore } from "./explore";
import { PlacesHere } from "./places";
import "./explore.css";
import "./docs.css";
import "../../../apps/examples/gallery/diagram.css";
import "./dark.css";
import { setTheme, theme } from "./strings";
import { resumeHandoff } from "../src/account/sign-in/sign-in";
import { ENTRY_TRIES } from "../entry-retry";
import { onChunkFailed } from "../src/lib/chunk-retry";
import { chunkGone } from "../src/lib/stale-chunks";
import { GUEST_REPORTS, SHELL_APP } from "../src/platform/telemetry/error-reports";
import { watchTranslation } from "../src/platform/browser/translated";

setTheme(theme(), false);
try {
  sessionStorage.removeItem(ENTRY_TRIES);
} catch {
  // Storage blocked: nothing counted them.
}
// A lazy file that is gone (404) is counted, once a page, where a signed-out shell's errors go. This page files nothing else.
let told = false;
onChunkFailed(async (error) => {
  if (!(await chunkGone(error)) || told) return;
  told = true;
  const body = JSON.stringify({ app: SHELL_APP, reports: [{ code: "chunk-gone", message: "", count: 1 }] });
  void fetch(GUEST_REPORTS, { method: "POST", headers: { "content-type": "application/json" }, body, cache: "no-store", credentials: "omit" }).catch(() => {});
});
// An installed app that came back from signing in through Safari, started over here (members-only's guest Home): back to paste its code.
resumeHandoff();
// The scrollbar's width, which the page keeps as room while a dialog holds it still (explore.css html:has).
document.documentElement.style.setProperty("--scrollbar", `${innerWidth - document.documentElement.clientWidth}px`);

watchTranslation();

const places = { current: keepPlaces({ key: "alto:explore-places", page: () => location.pathname }) };

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <PlacesHere value={places}>
      <Explore />
    </PlacesHere>
  </StrictMode>,
);
