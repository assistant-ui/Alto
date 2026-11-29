// The page another app shows (app-embed.spec.ts): what is selected there, as appos.onSelection hears it.
import { appos } from "../../../packages/appos-client/src/index";

const out = document.getElementById("sel")!;
appos.onSelection((s) => {
  out.textContent = s ? `${s.app.name}|${s.address}|${s.lines?.join("-") ?? ""}|${s.text}` : "none";
});
