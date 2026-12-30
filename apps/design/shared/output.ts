import { resolveShape, shapeJsx, type Shape } from "./vector";
import { drawnValue, layers, roundedWidth, type Design, type Layer, type Op, type Style } from "./model";

export type View = { instance?: boolean; vector?: Shape; id: string; kind: Exclude<Layer["kind"], "instance">; style: Style; text: string; fill?: string; src?: string; input?: string; to?: string; children: View[] };

// With no intrinsic rounding, reserve the mean fractional advance for each wrapped item.
const wrapFallback = "@supports not (width: " + roundedWidth + ") { [data-design-wrap] { margin-inline-end: 0.5px; } }";

function fontParts(doc: Design) {
  return Object.entries(doc.fonts).flatMap(([name, weights]) =>
    Object.entries(weights).flatMap(([weight, ref]) => [
      '@font-face{font-family:"Design ' + name + '";font-weight:' + weight + ';font-display:swap;src:url("',
      doc.assets[ref]!, '") format("woff2")}\n',
    ]));
}

export function fontRules(doc: Design) {
  return wrapFallback + fontParts(doc).join("");
}

/** A list of families, with quotes around each that has a word no CSS name may be (the 3 of Source Sans 3, the M+ of M+ Code): without them the whole list is invalid. */
const quoted = (list: string) => list.replace(/(?:"[^"]*"|'[^']*'|\([^)]*\)|[^,])+/g, (item) => /["'()]/.test(item) || item.trim().split(/\s+/).every((word) => /^(?:--|-?[a-z_\u0080-\uffff])[\w\u0080-\uffff-]*$/i.test(word)) ? item : item.replace(item.trim(), '"$&"'));

function index(doc: Design) {
  return new Map(layers(doc.boards).map((node) => [node.id, node]));
}

export function resolveBoards(doc: Design, preview?: Extract<Op, { type: "style" }>) {
  const all = index(doc);
  return doc.boards.map((board) => resolve(doc, board, preview, all));
}

export function resolve(doc: Design, root: Layer, preview?: Extract<Op, { type: "style" }>, all = index(doc)): View {
  let vectorId = 0;
  function visit(layer: Layer, whiteSpace?: Style[string]): View {
    const n = layer.source ? all.get(layer.source)! : layer;
    if (n.kind === "instance") throw new Error("Component instance cannot reference another instance.");
    const style: Style = { boxSizing: "border-box", minWidth: 0, overflowWrap: "anywhere" };
    if (n.frame) Object.assign(style, { position: "relative", fontFamily: "system-ui, sans-serif", fontSize: 16, lineHeight: 1.4 });
    if (n.kind === "text") style.whiteSpace = whiteSpace ?? "pre-wrap";
    if (n.kind === "image") Object.assign(style, { maxWidth: "100%", objectFit: "cover" });
    if (n.kind === "button" || n.kind === "input") {
      Object.assign(style, { fontFamily: "inherit", fontSize: "inherit", fontWeight: "inherit", lineHeight: "inherit" });
      if (!n.style.border && !layer.style.border) style.borderStyle = n.style.borderWidth || layer.style.borderWidth ? "solid" : "none";
    }
    for (const [k, v] of Object.entries({ ...n.style, ...layer.style })) {
      const drawn = drawnValue(doc.tokens, v);
      if (drawn !== undefined) style[k] = drawn;
    }
    if (preview?.id === layer.id) {
      for (const [key, value] of Object.entries(preview.style)) {
        if (value === null) delete style[key]; else style[key] = value;
      }
    }
    const fill = layer.fill ?? n.fill;
    if (fill) {
      style.backgroundPosition ??= "center";
      style.backgroundSize ??= "cover";
      style.backgroundRepeat ??= "no-repeat";
    }
    if (style.backdropFilter) style.WebkitBackdropFilter = style.backdropFilter;
    if (typeof style.fontFamily === "string") {
      const name = style.fontFamily.split(",")[0]!.trim().replace(/^['"]|['"]$/g, "").normalize();
      // An embedded font may be named like a CSS word (Default, inherit), so its name always gets quotes.
      if (Object.hasOwn(doc.fonts, name)) style.fontFamily = '"Design ' + name + '", ' + style.fontFamily.trim().replace(/^[^"',]*[^"',\s]/, '"$&"');
      style.fontFamily = quoted(style.fontFamily);
    }
    if ((style.width || style.display === "flex") && style.position !== "absolute") style.maxWidth ??= "100%";
    if (n.kind === "button") style.whiteSpace ??= "normal";
    const children = n.children.map((child) => visit(child, style.whiteSpace ?? whiteSpace));
    if (children.some((c) => c.style.position === "absolute")) style.position ??= "relative";
    const row = style.display === "flex" && !String(style.flexDirection).startsWith("column");
    const flow = children.filter((c) => c.style.position !== "absolute");
    if (row && !style.flexWrap && flow.length > 1 && flow.every((c) => /^\d+(\.\d+)?(px)?$/.test(String(c.style.width)))) {
      const cells = flow.every((c) => c.style.height && c.style.width === flow[0]!.style.width);
      if (cells) {
        for (const child of flow) {
          child.style.flexShrink = 1;
          child.style.containerType = "inline-size";
          for (const label of child.children) {
            const size = label.style.fontSize;
            if (label.kind === "text" && size && /^\d+(?:px)?$/.test(String(size))) {
              label.style.fontSize = "min(" + parseFloat(String(size)) + "px, 100cqi)";
            }
          }
        }
      } else {
        style.flexWrap = "wrap";
      }
    }
    if (layer.hidden || n.hidden) style.display = "none";
    if (n.to) style.cursor = "pointer";
    const binding = layer.bind ?? n.bind;
    const text = binding ? doc.data[binding]! : layer.text || n.text;
    const vector = n.vector && resolveShape(n.vector, "v" + root.id.replace(/\./g, "_") + "-" + vectorId++ + "-", (v) => String(drawnValue(doc.tokens, v) ?? "none"));
    return { vector, instance: !!layer.source, id: layer.id, kind: n.kind, style, text, fill: fill && doc.assets[fill], src: n.src ? doc.assets[n.src] : undefined, input: n.input, to: n.to, children };
  }
  return visit(root);
}

const literal = (value: unknown) => "{" + JSON.stringify(value) + "}";
export function exportJsx(doc: Design, root: Layer, bundled = false) {
  const pages = new Map([[root.id, 0]]);
  const imports = new Set<string>();
  const screens: string[] = [];
  let date = false;
  const resources = new Map<string, string>();
  function resource(data: string) {
    if (!resources.has(data)) resources.set(data, "asset" + (resources.size + 1));
    return resources.get(data)!;
  }
  const fonts = [...layers(doc.boards).some((n) => n.style.width === roundedWidth) ? [wrapFallback] : [], ...fontParts(doc)].map((part) => part.startsWith("data:") ? resource(part) : JSON.stringify(part)).join(" + ");
  function element(v: View, depth: number): string {
    const pad = "  ".repeat(depth);
    const defaults: Style = v.kind === "board" ? { minHeight: "100dvh", width: "100%", colorScheme: "light" }
      : v.kind === "button" && !bundled ? { ...Object.keys(v.style).some((key) => key.startsWith("padding")) ? {} : { padding: "0 14px" },
          borderRadius: 999, height: 32, backgroundColor: "#191922", color: "#ffffff", cursor: "pointer" }
      : {};
    if (v.style.background) delete defaults.backgroundColor;
    const props = JSON.stringify({ ...defaults, ...v.style });
    const background = v.fill ? ', "backgroundImage": "url(" + ' + resource(v.fill) + ' + ")"' : "";
    const style = " style={" + props.slice(0, -1) + background + "}}" + (v.style.width === roundedWidth ? " data-design-wrap=\"true\"" : "");
    if (v.to && !pages.has(v.to)) pages.set(v.to, pages.size);
    const to = v.to && pages.get(v.to);
    const action = to === undefined ? "" : " onClick={(event) => { event.stopPropagation(); go(" + to + "); }}";
    const link = !v.to ? "" : ' role="link" tabIndex={0}' + action + ' onKeyDown={(event) => { if (event.key === "Enter") { event.stopPropagation(); go(' + to + '); } }}';
    const text = literal(v.text);
    const children = v.children.map((c) => element(c, depth + 1));
    switch (v.kind) {
      case "vector":
        return pad + shapeJsx(v.vector!, style + link, resource);
      case "board":
      case "box":
        return pad + "<div" + style + link + ">" + (children.length ? "\n" + children.join("\n") + "\n" + pad : "") + "</div>";
      case "image":
        return pad + "<img" + style + link + " src={" + resource(v.src!) + "} alt=" + text + " />";
      case "input":
        return pad + "<input" + style + ' autoComplete="off" type=' + literal(v.input || "text") + " aria-label=" + text + " placeholder=" + text + " />";
      case "button":
        return pad + '<button type="button"' + (bundled ? ' className="solid-btn"' : "") + style + action + ">" + text + "</button>";
      case "popover":
        imports.add("Pop");
        return pad + '<div' + style + '><Pop label=' + text + ' trigger={<button type="button" className="outline-btn">' + text + '</button>}><p>' + text + "</p></Pop></div>";
      case "date":
      case "calendar": {
        date = true;
        const name = v.kind === "date" ? "DatePicker" : "Calendar";
        imports.add(name);
        return pad + "<div" + style + "><Day Picker={" + name + "} label=" + text + " /></div>";
      }
      case "text":
        return pad + "<span" + style + link + ">" + text + "</span>";
      default:
        throw new Error("Unhandled view kind: " + (v.kind satisfies never));
    }
  }
  const all = index(doc);
  for (const [id] of pages) {
    const page = id === root.id ? root : doc.boards.find((b) => b.id === id)!;
    const body = element(resolve(doc, page, undefined, all), 2);
    screens.push(fonts ? "    <>\n      <style>{fonts}</style>\n" + body + "\n    </>" : body);
  }
  const kit = [...imports];
  const kitNames = kit.length ? ", " + kit.join(", ") : "";
  return [
    bundled ? 'import { React, createRoot' + kitNames + ' } from "./kit.js";' : 'import React from "react";',
    !bundled && kit.length ? 'import { ' + kit.join(", ") + ' } from "alto-ui/kit";' : "",
    !bundled && kit.length ? 'import "alto-ui/kit.css";' : "",
    ...[...resources].map(([data, name]) => "const " + name + " = " + JSON.stringify(data) + ";"),
    fonts ? "const fonts = " + fonts + ";" : "",
    date ? '\nfunction Day({ Picker, label }) {\n  const [day, change] = React.useState(null);\n  return <Picker label={label} value={day} onChange={change} />;\n}' : "",
    "\nexport default function App() {",
    pages.size > 1 || screens.some((s) => s.includes("onClick=")) ? "  const [page, go] = React.useState(0);" : "",
    ...screens.map((screen, i) => "  " + (i < screens.length - 1 ? "if (page === " + i + ") " : "") + "return (\n" + screen + "\n  );"),
    "}",
    bundled ? '\ncreateRoot(document.getElementById("root")).render(<App />);' : "",
  ].filter(Boolean).join("\n");
}
