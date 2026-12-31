import { saveName } from "alto-ui/save-name";
import { exportJsx } from "../shared/output";
import type { Design, Layer } from "../shared/model";

/** Hands the person a file: `name` with `ending` (".png"). */
export function download(name: string, ending: string, blob: Blob) {
  const url = URL.createObjectURL(blob);
  Object.assign(document.createElement("a"), { href: url, download: saveName(name, ending, "Design") }).click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function buildApp(doc: Design, board: Layer) {
  const [{ default: kit }, { strToU8, zipSync }, { transform }] = await Promise.all([import("virtual:design-kit"), import("fflate"), import("sucrase")]);
  const source = exportJsx(doc, board, true);
  const files = {
    ...kit,
    "index.html": '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>' + board.name.replaceAll("&", "&amp;").replaceAll("<", "&lt;") + '</title><link rel="icon" href="data:,"><link rel="manifest" href="./manifest.webmanifest"><link rel="stylesheet" href="./kit.css"><style>body,#root{height:auto;overflow:auto}</style></head><body><div id="root"></div><script type="module" src="./app.js"></script></body></html>',
    "manifest.webmanifest": JSON.stringify({ name: board.name, start_url: "/", version: "1.0.0", display: "standalone", alto: { apis: [] } }, null, 2),
    "App.jsx": source,
    "app.js": transform(source, { transforms: ["jsx"], production: true }).code,
  };
  const archive = zipSync(Object.fromEntries(Object.entries(files).map(([path, data]) => [path, strToU8(data)])));
  download(board.name, ".zip", new Blob([new Uint8Array(archive)], { type: "application/zip" }));
}
