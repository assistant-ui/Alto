import { emptyDoc } from "../shared/model/nodes";
import { parseDoc } from "../shared/model/serialize";
import { childrenOf } from "../shared/model/tree";
import { Problem } from "./app";
import { download, exportNodes } from "./canvas/export";

const button = "h-7 rounded-md border border-line px-3 text-[12px] hover:bg-hover";

/**
 * A file with no account behind it: made signed out, or one the account can't be asked for now. Nothing is drawn in it.
 * `json`: the design this browser kept for it (move.ts), shown to be still here and saved as a file from here.
 */
export function LeftHere({ json }: { json: string | undefined }) {
  const read = json === undefined ? { ok: true as const, value: emptyDoc() } : parseDoc(json);
  const layers = read.ok ? childrenOf(read.value, null) : [];
  const [title, text] = !read.ok
    ? ["This design can't be read", "It is still in this browser. Download it to keep it."]
    : layers.length
      ? ["This design is still in this browser", "Frame keeps designs in your account. Open this one signed in to Alto and online, and it moves there, where you can edit it again."]
      : ["Designs are kept in your account", "Open this one signed in to Alto and online to draw in it."];
  return (
    <Problem title={title} text={text}>
      <button type="button" onClick={() => location.reload()} className={button}>
        Try again
      </button>
      {!read.ok && (
        <button type="button" onClick={() => download(new Blob([json!], { type: "application/json" }), "frame-damaged.json")} className={button}>
          Download it
        </button>
      )}
      {read.ok && layers.some((layer) => layer.visible) && (
        <button type="button" onClick={() => void exportNodes(read.value, layers.map((layer) => layer.id), "svg")} className={button}>
          Save as SVG
        </button>
      )}
    </Problem>
  );
}
