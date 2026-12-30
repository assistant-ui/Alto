import { alto, type Linkable } from "@alto-os/sdk";
import { errorText } from "alto-ui/error-text";
import { textOf } from "alto-ui/file-text";
import { ChoiceField, Dialog, Field, FileInput, Item, Menu, Notice, Segments, TextField } from "alto-ui/kit";
import { useState } from "react";
import { tokenValue, type Design, type Layer, type Op } from "../shared/model";

type Data = Design["data"];
function flatten(value: unknown) {
  const fields: Data = {};
  function visit(v: unknown, path: string, depth: number) {
    if (depth > 10 || path.length > 80) throw new Error("Use shorter keys and up to ten levels of data.");
    if (v && typeof v === "object") {
      for (const [name, child] of Object.entries(v)) {
        if (!/^[\w-]+$/.test(name)) throw new Error("Use letters, digits, underscores and hyphens for field names.");
        visit(child, path ? path + "." + name : name, depth + 1);
      }
    } else if (v !== null) {
      if (path in Object.prototype) throw new Error("Choose a different field name.");
      fields[path || "value"] = String(v);
    }
  }
  visit(value, "", 0);
  const count = Object.keys(fields).length;
  if (!count || count > 500) throw new Error("Choose a JSON file with 1 to 500 values.");
  return fields;
}

export function Library({ doc, node, edit, close, start }: {
  doc: Design; node?: Layer; edit: (ops: Op[]) => Promise<boolean>; close: () => void; start: "Data" | "Tokens" | "Fonts";
}) {
  const [section, setSection] = useState<string>(start);
  const [family, setFamily] = useState(String(node?.style.fontFamily ?? "").split(",")[0]!.trim().replace(/^['"]|['"]$/g, ""));
  const [weight, setWeight] = useState(String(node?.style.fontWeight ?? 400));
  const [fontFile, choose] = useState<File>();
  const [name, setName] = useState("");
  /** Undefined for a saved token picked and not changed here: its value is the design's, which others may change. */
  const [typed, setValue] = useState<string | undefined>("");
  const [property, setProperty] = useState(node?.style.backgroundColor !== undefined ? "backgroundColor" : "background");
  const [files, setFiles] = useState<Linkable[]>();
  const [pending, setPending] = useState<Data>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const load = async (fn: () => Promise<void>) => {
    setError("");
    setBusy(true);
    try { await fn(); } catch (e) { setError(errorText(e)); } finally { setBusy(false); }
  };
  const write = (ops: Op[]) => void load(async () => {
    if (await edit(ops)) close();
    else setError("Couldn't save. Check for missing fields or tokens still in use.");
  });
  /** The name as the design keeps it. */
  const key = family.trim().normalize();
  function useFont(): Op {
    return { type: "style", id: node!.id, style: { fontFamily: key, fontWeight: Number(weight) } };
  }
  const token = name.trim();
  const value = typed ?? String(doc.tokens[token] ?? "");
  const definition: Op[] = typed === undefined ? [] : [{ type: "token", key: token, value: tokenValue(typed) }];
  const definitions = Object.entries(doc.tokens);
  return <Dialog open onOpenChange={(v) => !v && close()} title="Design library">
    <div className="design-form">
      <Segments label="Library" value={section} options={["Tokens", "Data", "Fonts"].map((value) => ({ value, label: value }))} onChange={setSection} />
      {section === "Fonts" ? <>
        <p>Embed a WOFF2 font you can share. It travels with the design and exported code.</p>
        {Object.keys(doc.fonts).map((name) => <div key={name} className="design-actions">
          <button type="button" className="muted-btn" onClick={() => setFamily(name)}>{name}</button>
          {Object.keys(doc.fonts[name]!).map((w) => <button type="button" key={w} className="outline-btn" onClick={() => { setFamily(name); setWeight(w); }}>{w}</button>)}
        </div>)}
        <Field label="Font family"><TextField value={family} placeholder="Family name" onChange={(e) => setFamily(e.target.value)} /></Field>
        <Field label="Font weight"><ChoiceField value={weight} options={Array.from({ length: 9 }, (_, i) => ({ value: String(100 * (i + 1)), label: String(100 * (i + 1)) }))} onChange={setWeight} /></Field>
        <FileInput label="Font file" maxSize={295000} accept={[".woff2","font/woff2"]} value={fontFile ? [fontFile] : []} disabled={busy} onChange={([file]) => choose(file)} />
        <button type="button" className="solid-btn" disabled={busy || !key || !fontFile} onClick={() => void load(async () => {
          const buffer = await fontFile!.arrayBuffer();
          await new FontFace("Preview", buffer).load();
          const value = await new Promise<string>((ok, bad) => {
            const reader = new FileReader();
            reader.onload = () => ok(String(reader.result));
            reader.onerror = () => bad(reader.error);
            reader.readAsDataURL(new Blob([buffer], { type: "font/woff2" }));
          });
          if (await edit([{ type: "font", family: key, weight, value }, ...node ? [useFont()] : []])) close();
          else setError("Check the family name and WOFF2 file, then try again.");
        })}>{node ? "Save and apply font" : "Save font"}</button>
        {node && doc.fonts[key]?.[weight] && <button type="button" className="outline-btn" onClick={() => write([useFont()])}>Apply to {node.name}</button>}
        {doc.fonts[key]?.[weight] && <button type="button" className="muted-btn" onClick={() => write([{ type: "font", family: key, weight, value: null }])}>Remove this weight</button>}
      </> : section === "Tokens" ? <>
        {definitions.length > 0 && <ChoiceField label="Saved token" value={token in doc.tokens ? token : ""} options={[{ label: "New token", value: "" }, ...definitions.map(([k, v]) => ({ value: k, label: k + " · " + v }))]} onChange={(k) => { setName(k); setValue(k ? undefined : ""); }} />}
        <Field label="Token name"><TextField placeholder="accent" value={name} onChange={(e) => { setName(e.target.value); if (e.target.value.trim() !== token) setValue(value && value === String(doc.tokens[e.target.value.trim()] ?? "") ? undefined : value); }} /></Field>
        <Field label="Value"><TextField placeholder="#6758ed" value={value} onChange={(e) => setValue(e.target.value)} /></Field>
        {node && <Field label={"Apply to " + node.name}><ChoiceField value={property} options={["background", "backgroundColor", "color", "gap", "padding", "borderRadius", "fontSize", "fontWeight", "fontFamily"].map((value) => ({ value, label: value }))} onChange={setProperty} /></Field>}
        <div className="design-actions">
          <button type="button" className="outline-btn" disabled={busy || !token || !typed?.trim()} onClick={() => write(definition)}>Save token</button>
          {node && <button type="button" className="solid-btn" disabled={busy || !token || !value.trim()} onClick={() => write([
            ...definition,
            { type: "style", id: node.id, style: { [property]: "$" + token } },
          ])}>Save and apply</button>}
        </div>
      </> : <>
        <p>Import values for text and labels. Everyone with this design can read the imported values. Import again to refresh matching fields.</p>
        <FileInput label="JSON data" accept={[".json","application/json"]} maxSize={150000} value={[]} disabled={busy} onChange={([file]) => file && void load(async () => setPending(flatten(JSON.parse(await textOf(file)))))} />
        {files ? <Menu label="Alto files" trigger={<button className="outline-btn">Choose a file</button>}>
          {files.map((f) => <Item key={f.url} onSelect={() => setPending({ fileName: f.name, fileApp: f.app.name })}>{f.name}</Item>)}
        </Menu> : <button className="outline-btn" disabled={busy} onClick={() => void load(async () => {
          const links = (await alto.files.links()).filter((f) => f.kind === "file");
          if (!links.length) throw new Error("No Alto files are available.");
          setFiles(links);
        })}>Use an Alto file name</button>}
        <div className="design-values">{Object.entries(pending ?? doc.data).map(([k, v]) => <p key={k}><strong>{k}</strong> {v}</p>)}</div>
        {pending && <button className="solid-btn" disabled={busy} onClick={() => write([{ type: "data", values: pending }])}>Replace shared data</button>}
      </>}
      {error && <Notice tone="problem" title={error} />}
    </div>
  </Dialog>;
}
