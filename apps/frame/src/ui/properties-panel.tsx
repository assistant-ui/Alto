import { firstPress } from "alto-ui/first-press";
import { ErrorLine } from "alto-ui/kit/error-line";
import { useRowKeys } from "alto-ui/use-row-keys";
import { useState } from "react";
import { exportNodes, type ExportFormat } from "../canvas/export";
import { measureWith } from "../canvas/measure";
import { normalizeAngle } from "../../shared/model/geometry";
import { TYPE_NAMES } from "../../shared/model/nodes";
import { transact } from "../../shared/model/transact";
import type { Doc, Fill, FontFamily, LayoutDirection, NodeProps, Op, SceneNode, Stroke, TextAlign } from "../../shared/model/types";
import type { AlignMode } from "../model/layout-ops";
import { resizeOps } from "../model/transform-ops";
import { alignSelection, distributeSelection } from "../state/actions";
import { useEditor, useEditorState } from "../state/editor";
import { ColorSwatch, endTyping, HexField, IconButton, NumberField, Section, Segmented, SelectField } from "./controls";
import type { IconName } from "./icons";

type Build = (doc: Doc) => Op[];

const ALIGNS: { mode: AlignMode; icon: IconName; label: string }[] = [
  { mode: "left", icon: "alignLeft", label: "Align left" },
  { mode: "center", icon: "alignCenter", label: "Align horizontal centers" },
  { mode: "right", icon: "alignRight", label: "Align right" },
  { mode: "top", icon: "alignTop", label: "Align top" },
  { mode: "middle", icon: "alignMiddle", label: "Align vertical centers" },
  { mode: "bottom", icon: "alignBottom", label: "Align bottom" },
];

const FONT_FAMILIES: { value: FontFamily; label: string }[] = [
  { value: "sans", label: "System sans" },
  { value: "serif", label: "Serif" },
  { value: "mono", label: "Monospace" },
];

const FONT_WEIGHTS = [
  [100, "Thin"],
  [200, "Extra light"],
  [300, "Light"],
  [400, "Regular"],
  [500, "Medium"],
  [600, "Semibold"],
  [700, "Bold"],
  [800, "Extra bold"],
  [900, "Black"],
].map(([value, label]) => ({ value: value as number, label: label as string }));

const NEW_FILL: Fill = { color: "#d4d4d4", opacity: 1 };
const NEW_STROKE: Stroke = { color: "#1f1f1f", opacity: 1, width: 1 };

/** The shared value of `get` across nodes that have it, "mixed" when they differ, undefined when none do. */
function common<T>(nodes: readonly SceneNode[], get: (n: SceneNode) => T | undefined): T | "mixed" | undefined {
  const values = nodes.map(get).filter((v): v is T => v !== undefined);
  const [first] = values;
  if (first === undefined) return undefined;
  const key = JSON.stringify(first);
  return values.every((v) => JSON.stringify(v) === key) ? first : "mixed";
}

export function PropertiesPanel() {
  const editor = useEditor();
  const doc = useEditorState((s) => s.preview ?? s.doc);
  const committed = useEditorState((s) => s.doc);
  const selection = useEditorState((s) => s.selection);
  const readOnly = useEditorState((s) => s.readOnly);
  const [format, setFormat] = useState<ExportFormat>("png2");
  const [unmade, setUnmade] = useState<string>();
  const nodes = selection.flatMap((id) => (doc.nodes[id] ? [doc.nodes[id] as SceneNode] : []));

  if (nodes.length === 0) {
    return (
      <Shell title="Properties">
        <p className="px-3 py-3 text-[11px] text-dim">Select a layer to {readOnly ? "see its properties" : "edit it"}</p>
      </Shell>
    );
  }

  const commit = (build: Build) => editor.commit(build(editor.getState().doc));
  const preview = (build: Build) => {
    const base = editor.getState().doc;
    editor.showPreview({ ...transact(base, build(base)).doc, base });
  };
  /** Ops setting props on every selected node `props` returns something for. */
  const each =
    (props: (n: SceneNode, doc: Doc) => NodeProps | Op[] | undefined): Build =>
    (d) =>
      selection.flatMap((id) => {
        const n = d.nodes[id];
        const p = n && props(n, d);
        if (!p) return [];
        return Array.isArray(p) ? p : [{ type: "set", id, props: p } satisfies Op];
      });
  const field = (props: (v: number, n: SceneNode, doc: Doc) => NodeProps | Op[] | undefined) => ({
    onCommit: (v: number) => commit(each((n, d) => props(v, n, d))),
    onPreview: (v: number) => preview(each((n, d) => props(v, n, d))),
    onCancel: () => editor.cancelPreview(),
  });

  const only = nodes.length === 1 ? nodes[0] : undefined;
  const allLines = nodes.every((n) => n.type === "line");
  const frames = nodes.filter((n) => n.type === "frame");
  const texts = nodes.filter((n) => n.type === "text");
  const painted = nodes.filter((n) => n.type !== "group");
  const radius = common(nodes, (n) => ("cornerRadius" in n ? n.cornerRadius : undefined));
  const fills = common(painted, (n) => ("fills" in n ? n.fills : undefined));
  const strokes = common(painted, (n) => ("strokes" in n ? n.strokes : undefined));
  /** The same as the file has them, while a preview shows others: a change is made to those. */
  const saved = (key: "fills" | "strokes") => common(painted.flatMap((n) => committed.nodes[n.id] ?? []), (n) => (key in n ? (n as unknown as Record<string, (Fill | Stroke)[]>)[key] : undefined));
  const textProp = <K extends "fontFamily" | "fontSize" | "fontWeight" | "align">(key: K) => common(texts, (n) => (n.type === "text" ? n[key] : undefined));
  const frameProp = <K extends "layoutDirection" | "layoutGap" | "layoutPadding" | "clipsContent">(key: K) => common(frames, (n) => (n.type === "frame" ? n[key] : undefined));
  const setText = (props: Partial<Pick<SceneNode & { type: "text" }, "fontFamily" | "fontSize" | "fontWeight">>) => each((n) => (n.type === "text" ? { ...props, ...measureWith(n, props) } : undefined));
  const setPaint = (key: "fills" | "strokes", update: (list: (Fill | Stroke)[]) => (Fill | Stroke)[]) => each((n) => (key in n ? { [key]: update((n as unknown as Record<string, (Fill | Stroke)[]>)[key] ?? []) } : undefined));
  const parentless = only && only.parentId === null;
  const direction = frameProp("layoutDirection");
  const gap = frameProp("layoutGap");
  const padding = frameProp("layoutPadding");
  const clips = frameProp("clipsContent");

  return (
    // A role that changes starts the fields over: what was being typed is dropped, as the canvas drops its preview.
    <Shell key={String(readOnly)} title={only ? only.name : `${nodes.length} layers`} subtitle={only ? TYPE_NAMES[only.type] : undefined}>
      <Section title="Align" disabled={readOnly}>
        <div className="flex justify-between">
          {ALIGNS.map((a) => (
            <IconButton key={a.mode} icon={a.icon} label={a.label} disabled={parentless} onClick={() => alignSelection(editor, a.mode)} />
          ))}
          <IconButton icon="distributeH" label="Distribute horizontally" disabled={nodes.length < 3} onClick={() => distributeSelection(editor, "horizontal")} />
          <IconButton icon="distributeV" label="Distribute vertically" disabled={nodes.length < 3} onClick={() => distributeSelection(editor, "vertical")} />
        </div>
      </Section>
      <Section title="Layout" disabled={readOnly}>
        <div className="grid grid-cols-2 gap-1.5">
          <NumberField label="X position" short="X" value={common(nodes, (n) => n.x) ?? 0} {...field((x) => ({ x }))} />
          <NumberField label="Y position" short="Y" value={common(nodes, (n) => n.y) ?? 0} {...field((y) => ({ y }))} />
          <NumberField label="Width" short="W" min={0} value={common(nodes, (n) => n.width) ?? 0} {...field((width, n, d) => resizeOps(d, n, { x: 0, y: 0, width, height: n.height }))} />
          <NumberField
            label="Height"
            short="H"
            min={0}
            disabled={allLines}
            value={common(nodes, (n) => n.height) ?? 0}
            {...field((height, n, d) => (n.type === "line" ? undefined : resizeOps(d, n, { x: 0, y: 0, width: n.width, height })))}
          />
          <NumberField label="Rotation" short="°" value={common(nodes, (n) => n.rotation) ?? 0} {...field((r) => ({ rotation: normalizeAngle(r) }))} />
          {radius !== undefined && <NumberField label="Corner radius" short="◜" min={0} value={radius} {...field((cornerRadius, n) => ("cornerRadius" in n ? { cornerRadius } : undefined))} />}
        </div>
      </Section>
      <Section title="Layer" disabled={readOnly}>
        <NumberField label="Opacity" short="◐" suffix="%" min={0} max={100} decimals={0} value={withPercent(common(nodes, (n) => n.opacity) ?? 1)} {...field((v) => ({ opacity: v / 100 }))} />
      </Section>
      {direction !== undefined && (
        <Section title="Auto layout" disabled={readOnly}>
          <Segmented<LayoutDirection>
            label="Direction"
            value={direction}
            options={[
              { value: "none", label: "No auto layout", icon: "noLayout" },
              { value: "horizontal", label: "Horizontal", icon: "arrowRight" },
              { value: "vertical", label: "Vertical", icon: "arrowDown" },
            ]}
            onChange={(layoutDirection) => commit(each((n) => (n.type === "frame" ? { layoutDirection } : undefined)))}
          />
          <div className="grid grid-cols-2 gap-1.5">
            <NumberField label="Gap between items" short="↔" value={gap ?? 0} {...field((layoutGap, n) => (n.type === "frame" ? { layoutGap } : undefined))} />
            <NumberField label="Padding" short="▢" min={0} value={padding ?? 0} {...field((layoutPadding, n) => (n.type === "frame" ? { layoutPadding } : undefined))} />
          </div>
          <label className="flex h-7 items-center gap-2 text-[11px]">
            <input
              type="checkbox"
              checked={clips === true}
              ref={(el) => {
                if (el) el.indeterminate = clips === "mixed";
              }}
              onChange={(e) => commit(each((n) => (n.type === "frame" ? { clipsContent: e.target.checked } : undefined)))}
              className="size-3.5 accent-mark"
            />
            Clip content
          </label>
        </Section>
      )}
      {texts.length > 0 && (
        <Section title="Text" disabled={readOnly}>
          <SelectField<FontFamily> label="Font family" value={textProp("fontFamily") ?? "sans"} options={FONT_FAMILIES} onChange={(fontFamily) => commit(setText({ fontFamily }))} />
          <div className="grid grid-cols-2 gap-1.5">
            <NumberField label="Font size" short="Aa" min={1} value={textProp("fontSize") ?? 16} {...field((fontSize, n) => (n.type === "text" ? { fontSize, ...measureWith(n, { fontSize }) } : undefined))} />
            <SelectField<number> label="Font weight" value={textProp("fontWeight") ?? 400} options={FONT_WEIGHTS} onChange={(fontWeight) => commit(setText({ fontWeight }))} />
          </div>
          <Segmented<TextAlign>
            label="Text alignment"
            value={textProp("align") ?? "left"}
            options={[
              { value: "left", label: "Align text left", icon: "textLeft" },
              { value: "center", label: "Align text center", icon: "textCenter" },
              { value: "right", label: "Align text right", icon: "textRight" },
            ]}
            onChange={(align) => commit(each((n) => (n.type === "text" ? { align } : undefined)))}
          />
        </Section>
      )}
      {painted.length > 0 && (
        <PaintSection
          title="Fill"
          kind="fills"
          list={fills}
          saved={saved("fills")}
          onAdd={() => commit(setPaint("fills", (list) => [...(fills === "mixed" ? [] : list), { ...NEW_FILL }]))}
          onChange={(update, live) => (live ? preview : commit)(setPaint("fills", update))}
        />
      )}
      {painted.length > 0 && (
        <PaintSection
          title="Stroke"
          kind="strokes"
          list={strokes}
          saved={saved("strokes")}
          onAdd={() => commit(setPaint("strokes", (list) => [...(strokes === "mixed" ? [] : list), { ...NEW_STROKE }]))}
          onChange={(update, live) => (live ? preview : commit)(setPaint("strokes", update))}
        />
      )}
      <Section title="Export">
        <div className="flex gap-1.5">
          <SelectField<ExportFormat>
            label="Export format"
            value={format}
            options={[
              { value: "png1", label: "PNG 1x" },
              { value: "png2", label: "PNG 2x" },
              { value: "svg", label: "SVG" },
            ]}
            onChange={(next) => {
              setFormat(next);
              setUnmade(undefined);
            }}
          />
          <button
            type="button"
            onClick={() => {
              endTyping();
              setUnmade(undefined);
              void exportNodes(editor.getState().doc, selection, format).catch(() => setUnmade(selection.join()));
            }}
            className="h-7 shrink-0 rounded-md bg-mark px-3 text-[11px] font-medium text-mark-foreground hover:brightness-110"
          >
            Export
          </button>
        </div>
        {unmade === selection.join() && (
          <ErrorLine className="mt-2 text-[11px]">
            Not exported: this may be too large for a PNG. Try {format === "png2" ? "PNG 1x or SVG" : "SVG"}.
          </ErrorLine>
        )}
      </Section>
    </Shell>
  );
}

function withPercent(v: number | "mixed"): number | "mixed" {
  return v === "mixed" ? v : v * 100;
}

function Shell({ title, subtitle, children }: { title: string; subtitle?: string; children: React.ReactNode }) {
  return (
    <div className="flex h-full min-h-0 flex-col">
      <h2 className="flex h-10 shrink-0 items-center gap-2 border-b border-line px-3 text-[12px] font-semibold">
        <span className="truncate">{title}</span>
        {subtitle && <span className="font-normal text-dim">{subtitle}</span>}
      </h2>
      <div className="min-h-0 flex-1 overflow-y-auto">{children}</div>
    </div>
  );
}

const NONE: Stroke[] = [];
const samePaint = (a: Fill | Stroke, b: Fill | Stroke) => a.color === b.color && a.opacity === b.opacity && ("width" in a && a.width) === ("width" in b && b.width);

function PaintSection({
  title,
  kind,
  list,
  saved,
  onAdd,
  onChange,
}: {
  title: string;
  kind: "fills" | "strokes";
  /** As the page shows them, and as the file has them. */
  list: (Fill | Stroke)[] | "mixed" | undefined;
  saved: (Fill | Stroke)[] | "mixed" | undefined;
  onAdd: () => void;
  onChange: (update: (list: (Fill | Stroke)[]) => (Fill | Stroke)[], live?: boolean) => void;
}) {
  const editor = useEditor();
  const readOnly = useEditorState((s) => s.readOnly);
  const rows = Array.isArray(saved) ? saved : NONE;
  const keys = useRowKeys(rows, samePaint);
  const noun = kind === "fills" ? "fill" : "stroke";
  const update = (i: number, patch: Partial<Stroke>) => (l: (Fill | Stroke)[]) => l.map((p, j) => (j === i ? { ...p, ...patch } : p));
  return (
    <Section title={title} action={<IconButton icon="plus" label={`Add ${noun}`} disabled={readOnly} onClick={onAdd} />}>
      {saved === "mixed" && <p className="text-[11px] text-dim">{readOnly ? "Mixed" : "Mixed. Adding one replaces them."}</p>}
      {/* Somebody else may add or remove one under a preview: what it shows is of the paints before that. */}
      {(Array.isArray(list) && list.length === rows.length ? list : rows).map((paint, i) => (
        <div key={keys[i]} className="flex items-center gap-1">
          <div className="flex h-7 min-w-0 flex-1 items-center gap-1 rounded-md bg-field pl-1.5">
            <ColorSwatch label={`${title} ${i + 1} color`} color={paint.color} disabled={readOnly} onPreview={(color) => onChange(update(i, { color }), true)} onCommit={(color) => onChange(update(i, { color }))} onCancel={() => editor.cancelPreview()} />
            <HexField label={`${title} ${i + 1} hex`} color={paint.color} readOnly={readOnly} onCommit={(color) => onChange(update(i, { color }))} />
          </div>
          <div className="w-[68px] shrink-0">
            {"width" in paint ? (
              <NumberField
                label={`${title} ${i + 1} width`}
                short="≡"
                min={0}
                disabled={readOnly}
                value={paint.width}
                onPreview={(width) => onChange(update(i, { width }), true)}
                onCancel={() => editor.cancelPreview()}
                onCommit={(width) => onChange(update(i, { width }))}
              />
            ) : (
              <NumberField
                label={`${title} ${i + 1} opacity`}
                short="◐"
                suffix="%"
                min={0}
                max={100}
                decimals={0}
                disabled={readOnly}
                value={paint.opacity * 100}
                onPreview={(v) => onChange(update(i, { opacity: v / 100 }), true)}
                onCancel={() => editor.cancelPreview()}
                onCommit={(v) => onChange(update(i, { opacity: v / 100 }))}
              />
            )}
          </div>
          <IconButton
            icon="minus"
            label={`Remove ${noun} ${i + 1}`}
            disabled={readOnly}
            onClick={firstPress(() => {
              // A field being typed in (this row's or another's) commits to the paint it was on before the rows shift.
              endTyping();
              onChange((l) => l.filter((_, j) => j !== i));
            })}
          />
        </div>
      ))}
    </Section>
  );
}
