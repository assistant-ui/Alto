import { errorText } from "alto-ui/error-text";
import { Dialog, Field, Notice, SettingsRow, Switch, TextField } from "alto-ui/kit";
import { useEffect, useMemo, useRef, useState } from "react";
import { inspectImport, parseSource, prepare } from "../shared/jsx";
import { limits, type Design, type Layer, type Op, type Style } from "../shared/model";
import { importPicture } from "./pictures";

type Props = {
  doc: Design; parent?: Layer; jsx: string; change: (text: string) => void; close: () => void;
  insert: (nodes: Layer[], ops: Op[], separate: boolean) => Promise<boolean>;
};

export function Import({ doc, parent, jsx, change, close, insert }: Props) {
  const [values, set] = useState<Style>({});
  const [variables, setVariables] = useState<Style>({});
  const [problem, fail] = useState("");
  const [separate, setSeparate] = useState<boolean>();
  const [busy, pending] = useState(false);
  const controller = useRef<AbortController>(undefined);
  useEffect(() => () => controller.current?.abort(), []);
  const parsed = useMemo(() => {
    if (!jsx.trim()) return {};
    try { return { info: inspectImport(doc, jsx, parent ? separate : true) }; }
    catch (e) { return { error: errorText(e) }; }
  }, [jsx, doc, !!parent, separate]);
  const { info } = parsed;
  const missing = info?.missing ?? [];
  const remaining = missing.filter((key) => !variables[key]);
  const newBoard = info?.newBoard ?? separate ?? !parent;
  async function submit() {
    const control = controller.current = new AbortController();
    pending(true);
    fail("");
    try {
      const { nodes, tokens, fonts } = parseSource(jsx, doc);
      const signal = AbortSignal.any([control.signal, AbortSignal.timeout(30000)]);
      const ops = await prepare(doc, nodes, { ...tokens, ...values, ...variables }, (url) => importPicture(url, signal), true);
      signal.throwIfAborted();
      if (!await insert(nodes, [...ops, ...fonts], newBoard)) fail("The design changed or refused the import. Check the layers and try again.");
    } catch (e) {
      fail(errorText(e));
    } finally {
      control.abort();
      pending(false);
    }
  }
  const cancel = () => { controller.current?.abort(); close(); };
  return <Dialog open title="Insert JSX" about={"Paste inline JSX, including expanded layers from Paper, into " + (newBoard || !parent ? "a new artboard" : parent.name) + "."} onOpenChange={(v) => !v && cancel()}
    foot={<>
      <button type="button" className="muted-btn" onClick={cancel}>Cancel</button>
      <button type="button" className="solid-btn" disabled={busy || !info || remaining.some((key) => !values[key])} onClick={() => void submit()}>{busy ? "Importing…" : "Insert"}</button>
    </>}>
    <div className="design-form design-import">
      <div className="field"><textarea aria-label="JSX" rows={8} readOnly={busy} value={jsx} placeholder={'<div style={{ display: "flex", gap: 12 }}>\n  <button>Continue</button>\n</div>'} onChange={(e) => { change(e.target.value); fail(""); }} /></div>
      {parent && !info?.board && <SettingsRow label="New artboard"><Switch label="New artboard" on={newBoard} onChange={setSeparate} /></SettingsRow>}
      {info && <div className="design-import-info" role="status">
        <strong>{info.count.toLocaleString()} new layers{info.vectors > 0 && " · " + info.vectors + (info.vectors === 1 ? " editable SVG" : " editable SVGs")}</strong>
        <span>{(limits.layers - info.total.layers).toLocaleString()} layers left after import · about {Math.ceil(info.total.layout / 1000).toLocaleString()} of {(limits.layout / 1000).toLocaleString()} KB used</span>
        {info.images > 0 && <span>{info.images} {info.images === 1 ? "image will stay a bitmap." : "images will stay bitmaps."}{info.remote > 0 && " Image sizes are checked when downloaded."}</span>}
      </div>}
      {(problem || parsed.error) && <Notice tone="problem" title={problem || parsed.error!} />}
      {missing.length > 0 && <Field label="Paper tokens">
        <div className="field"><textarea aria-label="Paper tokens" rows={3} placeholder="Paste CSS variables or enter values below" readOnly={busy} onChange={(e) => {
          const pairs = Array.from(e.target.value.matchAll(/--([\w.-]+)\s*:\s*([^;}]+)/g), (m) => [m[1]!, m[2]!.trim()]);
          setVariables(Object.fromEntries(pairs));
          fail("");
        }} /></div>
      </Field>}
      {remaining.map((key) => <Field key={key} label={"--" + key}>
        <TextField readOnly={busy} value={String(values[key] ?? "")} onChange={(e) => { set({ ...values, [key]: e.target.value }); fail(""); }} />
      </Field>)}
    </div>
  </Dialog>;
}
