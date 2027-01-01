import { cut } from "../../../packages/protocol/src/cut";
import { composing, commitFirst } from "alto-ui/keys";
import { ArrowDown01Icon, ArrowDown02Icon, ArrowUp02Icon, Copy01Icon, Delete02Icon, TextBoldIcon, TextItalicIcon, TextUnderlineIcon } from "@hugeicons/core-free-icons";
import { ChoiceField, ColorPicker, Field, Fold, IconButton, Item, Menu, useNarrow, NumberField, Panel, Segments, SettingsRow, SettingsSection, Switch, TextField, useDraft } from "alto-ui/kit";
import { lay } from "alto-ui/lay";
import { useSharedDraft } from "alto-ui/shared-draft";
import type { UnsavedWords } from "../../shared/use-unsaved";
import { useLayoutEffect, useMemo, useRef, useState, type RefObject } from "react";
import { resolve } from "../shared/output";
import type { LibrarySection } from "./layers";
import { parts, type Shape } from "../shared/vector";
import { canLink, drawnAs, fillOf, hasText, filters, make, maxDimension, container, locate, resolveValue, type Design, type Layer, type Op } from "../shared/model";

type Save = (ops: Op[]) => Promise<boolean>;
type Props = {
  /** Another number puts it on its Design tab. */
  asked: number;
  canEdit: boolean; selected: Layer[]; lock?: Layer; width: number; size: (width: number) => void;
  group: () => void; ungroup: () => void; savePng: () => void; code: () => void; picture: () => void;
  doc: Design; node: Layer; edit: Save; editTo: (ops: Op[], to: string[]) => Promise<void>; close: () => void;
  /** The texts the file refused. */
  unsaved: UnsavedWords;
  page: string;
  duplicate: () => void; remove: () => void; library: (section: LibrarySection) => void; select: (id: string) => void;
};

function Value({ name, value, save, placeholder }: { placeholder?: string; name: string; value: string; save: (text: string) => Promise<boolean> }) {
  const base = useRef<string>(undefined);
  // Somebody else's value, once the field says it is there. Only Enter replaces it: not the caret or the page leaving.
  const seen = useRef<string>(undefined);
  const enter = useRef(false);
  const [error, setError] = useState<string>();
  const draft = useDraft(value, async (text) => {
    if (base.current !== undefined && base.current !== value && text !== value && !(enter.current && seen.current === value)) {
      seen.current = value;
      setError("Changed to " + (value || "empty") + ". Review and press Enter to replace.");
      return false;
    }
    const kept = text === value || await save(text);
    if (kept) {
      base.current = seen.current = undefined;
      setError(undefined);
    }
    return kept;
  }, { typing: false });
  return <TextField label={name} placeholder={placeholder} {...draft} error={error} onChange={(e) => {
    base.current ??= value;
    draft.onChange(e);
  }} onKeyDown={(e) => {
    if (e.key !== "Enter" || composing(e) || commitFirst(e)) return;
    enter.current = true;
    e.currentTarget.blur();
    enter.current = false;
  }} />;
}

function Paint({ name, value, save }: { name: string; value: string; save: (text: string) => Promise<boolean> }) {
  const [pending, set] = useState<string>();
  return <ColorPicker label={name} value={pending ?? value} alpha onChange={set} onSave={(color) => { set(undefined); void save(color); }} />;
}

function VectorEditor({ shape, save }: { shape: Shape; save: (s: Shape) => Promise<boolean> }) {
  const list = parts(shape);
  const [chosen, choose] = useState(() => Math.max(0, list.findIndex((part) => part.tag === "path")));
  const index = Math.min(chosen, list.length - 1);
  const part = list[index]!;
  const keys = new Set(Object.keys(part.attrs));
  if (part.tag !== "mask") for (const name of ["fill", "stroke", "strokeWidth"]) keys.add(name);
  return <SettingsSection name="Vector">
    <SettingsRow label="Shape">
      <ChoiceField label="Shape" value={String(index)} options={list.map((p, i) => ({ label: (i + 1) + " · " + p.tag, value: String(i) }))} onChange={(v) => choose(Number(v))} />
    </SettingsRow>
    {[...keys].filter((k) => !["id","mask","maskUnits"].includes(k)).map((key) => {
      const label = key === "d" ? "Path data" : key[0]!.toUpperCase() + key.slice(1).replace(/[A-Z]/g, (c) => " " + c.toLowerCase());
      return <SettingsRow key={index + key} label={label}>
        <Value name={label} value={part.attrs[key] ?? ""} save={(value) => {
          const copy: Shape = JSON.parse(JSON.stringify(shape));
          const attrs = parts(copy)[index]!.attrs;
          if (value.trim()) attrs[key] = value.trim(); else delete attrs[key];
          return save(copy);
        }} />
      </SettingsRow>;
    })}
  </SettingsSection>;
}

/** One panel for whichever layer is selected. The fields in it are made anew for each. */
export function Inspector(props: Props) {
  const { doc, node: { id, frame }, selected, canEdit, lock, edit, close, duplicate, remove, width, size } = props;
  const { index, siblings, parent } = locate(doc, id);
  const narrow = useNarrow();
  const many = selected.length > 1;
  const writable = canEdit && !lock;
  const move = (index: number) => void edit([{ type: "move", id, parent: parent?.id ?? null, index }]);
  const panel = useRef<HTMLElement>(null);
  const label = many ? selected.length + " layers" : frame ? "Artboard" : "Properties";
  return <Panel ref={panel} name={label} onClose={close} width={width} onWidth={narrow ? undefined : size}
    actions={writable && <>
      {parent && !many && <>
        <IconButton label="Move earlier" icon={ArrowUp02Icon} disabled={!index} onClick={() => move(index - 1)} />
        <IconButton label="Move later" icon={ArrowDown02Icon} disabled={index === siblings.length - 1} onClick={() => move(index + 1)} />
      </>}
      <IconButton label="Duplicate" icon={Copy01Icon} shortcut="mod+d" onClick={duplicate} />
      <IconButton label="Delete layer" icon={Delete02Icon} className="is-danger" onClick={remove} />
    </>}>
    <Fields key={id + " " + props.asked + " " + props.unsaved.left} panel={panel} {...props} />
  </Panel>;
}

function Fields({ panel, doc, node, selected, canEdit, lock, edit, editTo, library, select, group, ungroup, savePng, code, picture, unsaved, page }: Props & { panel: RefObject<HTMLElement | null> }) {
  const { id, frame, kind, style } = node;
  const { index, parent } = locate(doc, id);
  const many = selected.length > 1;
  const writable = canEdit && !lock;
  useLayoutEffect(() => {
    // None yet as the panel itself comes: that starts at its top, and looks for the focus by itself.
    const self = panel.current;
    if (self) self.querySelector(".panel-body")!.scrollTop = 0;
    const from = document.activeElement as HTMLElement | null;
    const pressed = () => !!document.activeElement?.matches("button:focus-visible");
    // A button that shows the keyboard's focus as these fields come gives it to the panel. As they go, and the panel stays, it does
    // so again: the button may go with them. Other focus in the panel goes back to what had it when they came.
    if (pressed()) self?.focus({ preventScroll: true });
    return () => {
      // As the panel closes, its ref is empty by now.
      const stays = panel.current;
      if ((stays ?? self)?.contains(document.activeElement)) (stays && pressed() ? stays : from?.isConnected ? from : undefined)?.focus({ preventScroll: true });
    };
  }, []);
  const [section, change] = useState("Design");
  const [details, setDetails] = useState(false);
  const set = (fields: Extract<Op, { type: "set" }>["fields"]) => edit([{ type: "set", id, fields }]);
  const patch = (style: Record<string, string | number | null>) => edit(selected.map((n) => ({ type: "style", id: n.id, style })));
  const paint = (key: string, value: string | number | null) => patch({ [key]: value });
  const keeps = useMemo(() => (writable ? unsaved.of(`${page}:${id}`) : undefined), [writable, unsaved, page, id]);
  // While a syllable is composed the field hasn't heard what somebody else wrote since.
  const text = useSharedDraft(node.text, async (text, from) => {
    const both = lay(from, text, node.text);
    return await set({ text: both.text }) && (both.below ? "below" : true);
  }, { code: true, unsaved: keeps });
  const [range, mark] = useState<{ start: number; end: number; value: string }>();
  async function splitText() {
    if (!range || !parent || node.text !== range.value || text.value !== node.text) return;
    const { start, end, value } = range;
    const children = [value.slice(0, start), value.slice(start, end), value.slice(end)].map((part) =>
      make("text", cut(part.trim(), 60) || "Space", { text: part }));
    const box: Layer = { ...node, kind: "box", text: "", style: { display: "inline", ...node.style },
      children: children.filter((run) => run.text) };
    await editTo([{ type: "remove", id }, { type: "insert", parent: parent.id, index, node: box }], [children[1]!.id]);
  }
  const at = (n: Layer, key: string) => (key === "fill" ? fillOf(n) : key);
  const multi = (key: string) => selected.some((n) => n.style[at(n, key)] !== style[at(node, key)]);
  const effective = resolve(doc, node).style;
  function effect(key: "filter" | "backdropFilter", part: "blur" | "saturation", label: string) {
    const values = selected.map((n) => {
      const raw = n.style[key] ?? (n.source ? locate(doc, n.source).node.style[key] : undefined);
      return filters(resolveValue(doc.tokens, raw ?? "none"));
    });
    const value = filters(effective[key])[part];
    const change = (v: number) => edit(selected.map((n, i) => {
      const next = { ...values[i]! };
      next[part] = Math.round(v);
      const { blur, saturation } = next;
      const css = [blur && "blur(" + blur + "px)", saturation !== 100 && "saturate(" + saturation + "%)"].filter(Boolean).join(" ");
      return { type: "style", id: n.id, style: { [key]: css || (n.source ? "none" : null) } };
    }));
    return <SettingsRow label={label}><NumberField label={label} unit={part === "blur" ? "px" : "%"} max={part === "blur" ? 20 : 200}
      value={values.some((v) => v[part] !== value) ? undefined : value} onChange={(v) => void change(v)} /></SettingsRow>;
  }
  const firstChild = node.children[0];
  function property(key: string, label: string, color = false) {
    const save = (s: string) => edit(selected.map((n) => ({ type: "style", id: n.id, style: { [at(n, key)]: s === "" ? null : /^-?\d+(\.\d+)?$/.test(s) ? Number(s) : s } })));
    const raw = multi(key) ? "" : String(style[at(node, key)] ?? "");
    return <SettingsRow key={key} label={label}>
      {color && /^#[\da-f]{6}([\da-f]{2})?$/i.test(raw)
        ? <Paint name={label} value={raw} save={save} />
        : <Value name={label} placeholder={multi(key) ? "Mixed" : "Auto"} value={raw} save={save} />}
    </SettingsRow>;
  }
  const option = (key: string, label: string, choices: string[]) =>
    <SettingsRow label={label}><ChoiceField label={label} value={multi(key) ? undefined : String(style[key] ?? "")}
      options={[{ value: "", label: "Default" }, ...choices.map((value) => ({ label: value, value }))]} onChange={(value) => void paint(key, value || null)} /></SettingsRow>;
  function dimension(key: "width" | "height", label: string) {
    if (frame) return <SettingsRow label={label}><NumberField label={label} unit="px" min={64} max={maxDimension} value={frame[key]}
      onChange={(v) => void edit(selected.map((n) => ({ type: "set", id: n.id, fields: { frame: { ...n.frame!, [key]: Math.round(v) } } })))} /></SettingsRow>;
    const value = style[key];
    return <SettingsRow label={label}>
      <Value name={label} value={multi(key) ? "" : String(value ?? "")} placeholder={multi(key) ? "Mixed" : "Auto"} save={(v) => paint(key, !v ? null : /^\d+(\.\d+)?$/.test(v) ? Number(v) : v)} />
      <Menu label={label + " sizing"} side="left" trigger={<IconButton icon={ArrowDown01Icon} label={label + " sizing"} />}>
        <Item onSelect={() => void paint(key, null)}>Auto</Item>
        <Item onSelect={() => void paint(key, "100%")}>Fill parent</Item>
        <Item onSelect={() => void paint(key, "fit-content")}>Fit content</Item>
      </Menu>
    </SettingsRow>;
  }
  const position = style.position === "absolute";
  const place = (key: "x" | "y", label: string) => <SettingsRow label={label}><NumberField label={label} min={-1000000} max={1000000} value={frame![key]} onChange={(value) => void set({ frame: { ...frame!, [key]: Math.round(value) } })} /></SettingsRow>;
  const typography = kind !== "image" && kind !== "vector" && !frame;
  const interaction = !many && canLink(node);
  const choices = ["Design", ...(interaction ? ["Prototype"] : []), "Inspect"];
  const showing = !writable ? "Inspect" : choices.includes(section) ? section : "Design";
  return <>
    {writable && <Segments label="Inspector" value={showing} onChange={change} options={choices.map((value) => ({ label: value, value }))} />}
    {lock && <div className="design-actions">
      <span>Locked by {lock.name}</span>
      {canEdit && <button className="outline-btn" type="button" onClick={() => void edit([{ type: "set", id: lock.id, fields: { locked: false } }])}>Unlock</button>}
    </div>}
    {showing === "Inspect" ? <SettingsSection name={node.name}>
      <dl className="design-values design-inspect">
        <dt>Layer</dt><dd>{kind}</dd>
        {frame && <><dt>Size</dt><dd>{frame.width} × {frame.height}</dd></>}
        {Object.entries(effective).map(([key, value]) => <div key={key}><dt>{key}</dt><dd>{String(value)}</dd></div>)}
      </dl>
      <div className="design-actions">
        <button type="button" className="outline-btn" onClick={code}>React code</button>
        <button type="button" className="solid-btn" disabled={node.hidden} onClick={savePng}>Save PNG</button>
      </div>
    </SettingsSection> : showing === "Prototype" ? <SettingsSection name={node.name}>
      <SettingsRow label="On click" about="Open an artboard in Preview and exported apps.">
        <ChoiceField label="On click" value={node.to ?? ""} options={[{ value: "", label: "No action" }, ...doc.boards.filter((b) => !b.hidden).map((b) => ({ label: b.name, value: b.id }))]} onChange={(to) => void set({ to: to || null })} />
      </SettingsRow>
      {node.to && <button type="button" className="outline-btn" onClick={() => select(node.to!)}>Go to destination</button>}
    </SettingsSection> : <>
      <SettingsSection>
        {!many && <SettingsRow label="Name"><Value name="Name" value={node.name} save={(name) => set({ name })} /></SettingsRow>}
        {!many && hasText(doc, node) && <>
          {["text", "button", "input"].includes(kind) && <SettingsRow label="Element">
            <ChoiceField label="Element" value={kind} options={[{ value: "text", label: "Text" }, { value: "button", label: "Button" }, { value: "input", label: "Input" }]}
              onChange={(value) => void edit([{ type: "convert", id, kind: value as "text" | "input" | "button" }])} />
          </SettingsRow>}
          {!node.bind && <Field label={{ image: "Alternative text", input: "Placeholder" }[drawnAs(doc, node).kind as string] ?? "Text"}>
            <div className="field"><textarea rows={2} {...text} onSelect={(event) => {
              const { selectionStart: start, selectionEnd: end, value } = event.currentTarget;
              mark(start < end && end - start < value.length ? { start, end, value } : undefined);
            }} /></div>
          </Field>}
          {kind === "text" && !node.bind && range && range.value === node.text && text.value === node.text &&
            <button type="button" className="outline-btn" onClick={() => void splitText()}>Style selection</button>}
        </>}
        {!many && (hasText(doc, node) || node.bind) && <SettingsRow label="Data"><ChoiceField label="Data" value={node.bind ?? ""} options={[{ value: "", label: "Manual" }, ...Object.keys(doc.data).map((value) => ({ label: value, value })), { label: "Import data…", value: "@data" }]} onChange={(bind) => bind === "@data" ? library("Data") : void set({ bind: bind || null })} /></SettingsRow>}
        {!many && kind === "input" && <SettingsRow label="Type"><ChoiceField label="Type" value={node.input ?? "text"} options={["text","email","password"].map((value) => ({ label: value, value }))} onChange={(input) => void set({ input: input as Layer["input"] })} /></SettingsRow>}
        {!frame && !many && (node.source ? <button className="muted-btn" onClick={() => select(node.source!)}>Edit component</button> :
          <SettingsRow label="Component"><Switch label="Component" on={!!node.component} onChange={(component) => void set({ component })} /></SettingsRow>)}
        {parent && <div className="design-actions">
          <button type="button" className="muted-btn" onClick={group}>{many ? "Group layers" : "Wrap in container"}</button>
          {!many && firstChild && !node.component && <button type="button" className="muted-btn" onClick={ungroup}>Ungroup</button>}
        </div>}
      </SettingsSection>
      {!many && node.vector && <VectorEditor shape={node.vector} save={(vector) => set({ vector })} />}
      <SettingsSection name="Layout">
        {frame && !many && <>
          <SettingsRow label="Fit content height"><Switch label="Fit content height" on={!!node.autoHeight} onChange={(autoHeight) => void set({ autoHeight })} /></SettingsRow>
          {place("x","X")}{place("y","Y")}
          <button type="button" className="muted-btn" onClick={() => void set({ frame: { ...frame, width: frame.height, height: frame.width } })}>Swap dimensions</button>
        </>}
        {!frame && <SettingsRow label="Position">
          <Segments label="Position" value={position ? "absolute" : "relative"} options={[{ label: "Flow", value: "relative" }, { label: "Free", value: "absolute" }]}
            onChange={(pos) => void patch(pos === "absolute" ? { position: pos, left: 0, top: 0 } : { position: pos, top: null, left: null, right: null, bottom: null })} />
        </SettingsRow>}
        {position && <>{property("left","Left")}{property("top","Top")}{property("right","Right")}{property("bottom","Bottom")}{property("zIndex","Stack order")}</>}
        {dimension("width", "Width")}{dimension("height", node.autoHeight ? "Min height" : "Height")}
        {container(node) && <>
          <SettingsRow label="Direction">
            <Segments label="Direction" value={String(style.flexDirection ?? "row")} options={[{ label: "Row", value: "row" }, { label: "Column", value: "column" }]} onChange={(flexDirection) => void patch({ display: "flex", flexDirection })} />
          </SettingsRow>
          {property("gap", "Gap")}{property("padding", "Padding")}
          {option("alignItems", "Align", ["stretch", "flex-start", "center", "flex-end", "baseline"])}
          {option("justifyContent", "Distribute", ["flex-start", "center", "flex-end", "space-between", "space-around", "space-evenly"])}
          <SettingsRow label="Wrap"><Switch label="Wrap" on={effective.flexWrap === "wrap"} onChange={(on) => void paint("flexWrap", on ? "wrap" : "nowrap")} /></SettingsRow>
          <SettingsRow label="Clip content"><Switch label="Clip content" on={style.overflow === "hidden" || style.overflow === "clip"} onChange={(on) => void paint("overflow", on ? "hidden" : null)} /></SettingsRow>
        </>}
        {!frame && property("flex", "Flex")}
        <button type="button" className="muted-btn" aria-expanded={details} onClick={() => setDetails(!details)}>{details ? "Fewer options" : "More layout options"}</button>
        <Fold open={details}>{details && <div>
          {property("minWidth","Min width")}{property("maxWidth","Max width")}{property("minHeight","Min height")}{property("maxHeight","Max height")}
          {property("margin","Margin")}{property("paddingInline","Side padding")}{property("paddingBlock","Vertical padding")}
          {option("alignSelf","Self alignment",["auto","stretch","flex-start","center","flex-end"])}
          {property("flexGrow","Grow")}{property("flexShrink","Shrink")}
          {property("fontFeatureSettings", "Font features")}{property("outline","Outline")}{property("outlineOffset","Outline offset")}
          {["Top", "Right", "Bottom", "Left"].map((edge) => property("border" + edge, edge + " border"))}
          {Object.keys(style).filter((k) => /^border(Left|Right|Top|Bottom).+/.test(k)).map((k) => property(k, k.replace(/[A-Z]/g, (c) => " " + c.toLowerCase())))}
        </div>}</Fold>
      </SettingsSection>
      {typography && <SettingsSection name="Typography">
        <div className="design-actions">
          <IconButton label="Bold" icon={TextBoldIcon} on={Number(style.fontWeight) >= 600} onClick={() => void paint("fontWeight", Number(style.fontWeight) >= 600 ? 400 : 700)} />
          <IconButton label="Italic" icon={TextItalicIcon} on={style.fontStyle === "italic"} onClick={() => void paint("fontStyle",style.fontStyle === "italic" ? null : "italic")} />
          <IconButton label="Underline" icon={TextUnderlineIcon} on={style.textDecoration === "underline"} onClick={() => void paint("textDecoration",style.textDecoration === "underline" ? null : "underline")} />
          <button type="button" className="tb" onClick={() => library("Fonts")}>Fonts</button>
        </div>
        {property("fontFamily","Typeface")}{property("fontSize","Font size")}{property("fontWeight","Weight")}
        {property("lineHeight","Line height")}{property("letterSpacing","Tracking")}
        {option("textAlign", "Text align", ["left", "center", "right", "justify"])}
        {option("textTransform","Case",["uppercase","lowercase","capitalize"])}
      </SettingsSection>}
      <SettingsSection name="Appearance">
        {property("fill", "Fill", true)}
        {kind !== "image" && property("color","Text color",true)}
        {property("borderRadius","Radius")}{property("border","Border")}{property("opacity","Opacity (0 to 1)")}
        {!frame && <SettingsRow label="Rotation"><NumberField label="Rotation" value={parseFloat(String(style.rotate ?? 0))} min={-360} max={360} unit="°" onChange={(v) => void paint("rotate", v + "deg")} /></SettingsRow>}
        {property("boxShadow","Shadow")}
        {effect("filter", "blur", "Layer blur")}
        {effect("filter", "saturation", "Saturation")}
        {effect("backdropFilter", "blur", "Backdrop blur")}
        {effect("backdropFilter", "saturation", "Backdrop saturation")}
        {!many && <div className="design-actions">
          <button type="button" className="muted-btn" onClick={picture}>{node.fill || node.src ? "Replace image" : "Add background image"}</button>
          {node.fill && <button type="button" className="muted-btn" onClick={() => void set({ fill: null })}>Clear image</button>}
        </div>}
        {kind === "image" && option("objectFit","Image fit",["cover","contain","fill","none"])}
        {node.fill && <>{option("backgroundSize","Image size",["cover","contain","100% 100%"])}{property("backgroundPosition","Position")}</>}
        {!many && <button type="button" className="muted-btn" onClick={() => library("Tokens")}>{Object.keys(doc.tokens).length ? "Apply a token" : "Create a token"}</button>}
      </SettingsSection>
    </>}
  </>;
}
