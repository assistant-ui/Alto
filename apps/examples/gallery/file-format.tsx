// Trace a request through a real .wbn. Use Alto's own packing order, offsets and decoder so changes
// to the format show up here. This chunk loads only for the file format article in either reader.
import { useState } from "react";
import { packFiles } from "../../../packages/app-bundle/src/pack.ts";
import { decodeResponse, parseAppBundle } from "../../../packages/app-bundle/src/swbn/sections.ts";
import html from "../examples/01-packing/03-pack/app/index.html?raw";
import script from "../examples/01-packing/03-pack/app/main.js?raw";
import css from "../examples/01-packing/03-pack/app/style.css?raw";

const bytes = packFiles([
  { path: "/index.html", body: html },
  { path: "/main.js", body: script },
  { path: "/style.css", body: css },
  { path: "/manifest.webmanifest", body: JSON.stringify({ name: "Hello", short_name: "Hello", start_url: "/", display: "standalone" }, null, 2) + "\n" },
]);
const { base, index, sections, buildHash } = parseAppBundle(bytes)!;
const regions = [
  { name: "Head", start: 0, length: base },
  ...index.map(({ url, offset, length }) => ({ name: url, start: base + offset, length })).sort((a, b) => a.start - b.start),
  { name: "Length", start: sections.get("responses")!.end, length: 9 },
];
const hex = (value: Uint8Array) => Array.from(value, (v) => v.toString(16).padStart(2, "0")).join("");

function download() {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([bytes.slice()], { type: "application/webbundle" }));
  a.download = "hello.wbn";
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 30_000);
}

export default function FileFormat() {
  const [path, setPath] = useState("/main.js");
  const entry = index.find((e) => e.url === path)!;
  const start = base + entry.offset;
  const end = start + entry.length;
  const response = decodeResponse(bytes.subarray(start, end));
  return (
    <section className="wbn-sample" aria-label="Explore hello.wbn">
      <div className="wbn-title">
        <span><strong>hello.wbn</strong> · {bytes.length} bytes</span>
        <button type="button" onClick={download}>Download example</button>
      </div>
      <div className="wbn-choices" role="group" aria-label="Choose a response">
        {regions.map(({ name }) => name.startsWith("/") && (
          <button key={name} type="button" aria-pressed={name === path} onClick={() => setPath(name)}>{name}</button>
        ))}
      </div>
      <div className="wbn-map" aria-hidden="true">
        {regions.map(({ name, start, length }) => (
          <span
            key={name}
            title={`${name} · ${length} bytes`}
            data-selected={name === path}
            style={{ left: `${100 * start / bytes.length}%`, width: `${100 * length / bytes.length}%` }}
          />
        ))}
      </div>
      <div className="wbn-labels" aria-hidden="true"><span>Head</span><span>Responses</span><span>Length</span></div>
      <div role="status" aria-atomic="true">
        <div className="wbn-title">
          <strong>Range: bytes={start}-{end - 1}</strong>
          <span>{entry.length} bytes</span>
        </div>
        <div className="wbn-math">
          Start at {base} (head) + {entry.offset} (offset). Read {entry.length - response.body.length} bytes of headers and framing, then {response.body.length} bytes of content.
        </div>
      </div>
      <details>
        <summary>Response and hashes</summary>
        <pre>{`${response.status} · ${response.headers["content-type"]}\n\n${new TextDecoder().decode(response.body).trimEnd()}`}</pre>
        <dl>
          <dt>SHA-256 of this response</dt>
          <dd>{hex(entry.sha256)}</dd>
          <dt>Build hash of hello.wbn</dt>
          <dd>{hex(buildHash)}</dd>
        </dl>
      </details>
    </section>
  );
}
