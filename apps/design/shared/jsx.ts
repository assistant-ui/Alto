import { parts, shapeJsx, vector, type Shape } from "./vector";
import { artboard, bytes, checkCapacity, checkSize, layerId, layers, limits, make, maxDimension, picture, roundedWidth, tokenNames, tokenValue, usage, type Design, type Kind, type Layer, type Op, type Style } from "./model";

const tags: Record<Kind, string> = {
  box: "div", text: "span", board: "Artboard", button: "button", input: "input", image: "img",
  calendar: "Calendar", date: "DatePicker", popover: "Popover", instance: "Instance", vector: "svg",
};
export const syntax = 'Paste expanded Paper JSX with layer-name and inline styles. Send Paper variables as tokens. Use div, pre, inline spans, svg with paths and shapes, button, input, img (inline PNG, JPEG, GIF or WebP), Calendar, DatePicker, Popover and Instance. Attributes are quoted strings: id, name, src, alt, placeholder, type, to (target artboard ID), bind (data key), source (component ID), component="true". Use style={{display: "flex", gap: 12, color: "$accent"}} with literal strings or numbers. No scripts, spreads, event handlers or arbitrary expressions.';

export function editable(n: Layer, assets: Design["assets"] = {}, doc?: Design): string {
  const refs = new Set<string>();
  for (const layer of layers([n])) {
    if (layer.src) refs.add(layer.src);
    if (layer.fill) refs.add(layer.fill);
  }
  const fonts: Style = {};
  if (doc) for (const [family, weights] of Object.entries(doc.fonts)) {
    for (const [weight, ref] of Object.entries(weights)) {
      refs.add(ref);
      fonts[family + " " + weight] = ref;
    }
  }
  const data = Object.fromEntries([...refs].map((ref) => [ref, assets[ref]]));
  const tokens = doc ? Object.fromEntries(references([n]).map((key) => [key, doc.tokens[key]])) : {};
  return markup(n, { assets: data, tokens, fonts });
}

function markup(n: Layer, resources?: Record<string, Style>): string {
  const attrs = {
    id: n.id, name: n.name, ...n.frame && Object.fromEntries(Object.entries(n.frame).map(([k, v]) => [k, String(v)])),
    autoHeight: n.autoHeight ? "true" : undefined,
    hidden: n.hidden ? "true" : undefined, locked: n.locked ? "true" : undefined,
    src: n.src, [n.vector ? "imageFill" : "fill"]: n.fill,
    ...Object.fromEntries(Object.entries(resources ?? {}).filter(([, value]) => Object.keys(value).length)),
    alt: n.kind === "image" ? n.text : undefined, placeholder: n.kind === "input" ? n.text : undefined,
    type: n.input, to: n.to, source: n.source, component: n.component ? "true" : undefined, bind: n.bind,
  };
  const start = "<" + tags[n.kind] + Object.entries(attrs).filter(([, v]) => v !== undefined).map(([k, v]) => " " + k + "={" + JSON.stringify(v) + "}").join("") + " style={" + JSON.stringify(n.style) + "}";
  if (n.vector) return shapeJsx(n.vector, start.slice(4));
  const content = n.children.map((child) => markup(child)).join("") || (n.text && !["input", "image"].includes(n.kind) ? "{" + JSON.stringify(n.text) + "}" : "");
  return start + (content ? ">" + content + "</" + tags[n.kind] + ">" : " />");
}

type Resources = { assets?: Style; tokens?: Style; fonts?: Style };

export function parseJsx(input: string, resources: Resources = {}): Layer[] {
  if (typeof input !== "string" || input.length > limits.edit) throw new Error("Send up to " + limits.edit + " characters of JSX.");
  let at = 0;
  let count = 0;
  function fail(): never {
    throw new Error("Unsupported JSX at character " + (at + 1) + ". " + syntax);
  }
  function match(pattern: RegExp) {
    pattern.lastIndex = at;
    const m = pattern.exec(input);
    if (!m) return "";
    at = pattern.lastIndex;
    return m[0];
  }
  const space = () => match(/\s+/y);
  const expect = (s: string) => {
    space();
    if (!input.startsWith(s, at)) fail();
    at += s.length;
  };
  function quoted(): string {
    space();
    const s = match(/"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'/y);
    if (!s) fail();
    const body = s.slice(1, -1).replace(/\\.|"/g, (part) => part === "\\'" ? "'" : part === '"' ? '\\"' : part);
    return JSON.parse('"' + body + '"');
  }
  function styles(): Style {
    expect("{");
    const entries: [string, string | number][] = [];
    space();
    while (input[at] !== "}") {
      const k = match(/[a-zA-Z]\w*/y) || quoted();
      expect(":");
      space();
      const num = match(/-?(?:\d+\.?\d*|\.\d+)/y);
      entries.push([k, num ? Number(num) : quoted()]);
      space();
      if (!match(/,/y)) break;
      space();
    }
    expect("}");
    return Object.fromEntries(entries);
  }
  let shapes = 0;
  function opening(svg: boolean, root = false) {
    const attrs: Record<string, string> = {};
    let style: Style = {};
    space();
    while (!input.startsWith("/>", at) && input[at] !== ">") {
      const attr = match(/[a-zA-Z][\w-]*/y);
      if (!attr || attr in Object.prototype || (!svg && !/^(name|layer-name|locked|hidden|style|id|src|fill|alt|placeholder|type|to|bind|source|component|x|y|width|height|autoHeight|assets|fonts|tokens)$/.test(attr))) fail();
      expect("=");
      space();
      const brace = match(/\{/y);
      if (attr === "assets" || attr === "tokens" || attr === "fonts") {
        if (!root || !brace || resources[attr]) fail();
        resources[attr] = styles();
      } else if (attr === "style" && brace) style = styles();
      else if (attr === "style") fail();
      else attrs[attr] = quoted();
      if (brace) expect("}");
      space();
    }
    return { attrs, style };
  }
  function graphic(tag: string, attrs: Shape["attrs"], depth = 0): Shape {
    if (++shapes > limits.shapes || depth > 12) fail();
    const children: Shape[] = [];
    if (!match(/\/>/y)) {
      expect(">");
      space();
      while (!input.startsWith("</", at)) {
        expect("<");
        const child = match(/[a-zA-Z]+/y);
        if (child === "image" || child === "text" || child === "use" || child === "foreignObject") {
          throw new Error("Cannot import SVG <" + child + ">. Expand it into paths or import it as a separate layer.");
        }
        const props = opening(true);
        for (const [k, v] of Object.entries(props.style)) props.attrs[k] = String(v);
        children.push(graphic(child, props.attrs, depth + 1));
        space();
      }
      expect("</" + tag);
      expect(">");
    }
    return { tag: tag as Shape["tag"], attrs, children };
  }
  function read(depth: number): Layer {
    if (++count > limits.layers) throw new Error("Import up to " + limits.layers + " layers on one page.");
    if (depth > limits.depth) fail();
    expect("<");
    const tag = match(/[a-zA-Z]+/y);
    let kind = tag === "pre" ? "box" : (Object.keys(tags) as Kind[]).find((k) => tags[k] === tag);
    if (!kind) fail();
    const { attrs, style } = opening(kind === "vector", !depth);
    if (tag === "pre") {
      style.whiteSpace ??= "pre";
      style.fontFamily ??= "monospace";
    }
    let svg: Shape | undefined;
    if (kind === "vector") {
      const rest = { ...attrs };
      for (const key of ["id", "layer-name", "xmlns", "name", "hidden", "locked", "to", "component", "imageFill"]) delete rest[key];
      const result = vector.safeParse(graphic(tag, rest));
      if (!result.success) {
        const issue = result.error.issues[0]!;
        const reason = issue.path.at(-1) === "tag" ? "Unsupported SVG element" : "Unsupported SVG attributes";
        throw new Error(reason + " in " + (attrs["layer-name"] || attrs.name || attrs.id || "this vector") + ". Use paths and basic shapes, or import the image separately.");
      }
      svg = result.data;
      if (attrs.imageFill) attrs.fill = attrs.imageFill; else delete attrs.fill;
    }
    let text = attrs.placeholder ?? attrs.alt ?? "";
    const children: Layer[] = [];
    const flush = () => {
      if (text) children.push(make("text", text.trim().slice(0, 60) || "Space", { text }));
      text = "";
    };
    if (!svg && !match(/\/>/y)) {
      expect(">");
      while (!input.startsWith("</", at)) {
        if (match(/<br\s*\/>/y)) text += "\n";
        else if (input[at] === "<") { flush(); children.push(read(depth + 1)); }
        else if (match(/\{/y)) {
          text += quoted();
          expect("}");
        } else {
          const chunk = match(/[^<{}]+/y);
          if (!chunk) fail();
          const raw = chunk.replace(/^[ \t]*\r?\n[ \t]*/, "").replace(/\r?\n[ \t]*$/, "");
          if (style.whiteSpace === "pre" && !chunk.trim() && /\n[ \t]+\n/.test(chunk)) text += " ";
          else if (raw.trim() || !chunk.includes("\n")) text += raw.replace(/&(lt|gt|amp|quot|apos|nbsp|#\d+|#x[\da-fA-F]+);/g, (_, code: string) => {
            if (code.startsWith("#")) return String.fromCodePoint(code[1] === "x" ? parseInt(code.slice(2), 16) : Number(code.slice(1)));
            return ({ lt: "<", gt: ">", amp: "&", quot: '"', apos: "'", nbsp: "\u00a0" })[code]!;
          });
        }
      }
      expect("</" + tag + ">");
    }
    if (children.length && kind === "text") { kind = "box"; style.display ??= "inline"; }
    if (kind === "box" && text && !children.length) {
      kind = "text";
      style.display ??= "block";
    }
    if (kind === "box" || kind === "board") {
      flush();
    }
    // Export writes type="button". Only an input's type is kept.
    if (kind === "button") delete attrs.type;
    if (kind === "input" && attrs.type && !["text","email","password"].includes(attrs.type)) fail();
    let fill = attrs.fill;
    if (style.backgroundImage !== undefined) {
      const url = /^url\(\s*(["']?)([^'")\s]+)\1\s*\)$/.exec(String(style.backgroundImage));
      if (url) {
        fill = url[2];
        delete style.backgroundImage;
      }
    }
    for (const [key, v] of Object.entries(style)) {
      if (typeof v !== "string") continue;
      const token = /^var\(\s*--([\w.-]+)\s*\)$/.exec(v);
      if (token) style[key] = "$" + token[1];
      if (/^(?:flexShrink|flexGrow|fontWeight|opacity|zIndex)$/.test(key) && /^-?\d+(?:\.\d+)?$/.test(v)) style[key] = Number(v);
    }
    const name = attrs.name?.trim() || attrs["layer-name"]?.trim() || text.trim().slice(0, 60) || tag;
    return make(kind, name.slice(0, 100), {
      ...attrs.id && { id: attrs.id }, children, text, style,
      ...svg && { vector: svg }, ...attrs.autoHeight === "true" && { autoHeight: true },
      ...fill && { fill }, ...attrs.hidden === "true" && { hidden: true }, ...attrs.locked === "true" && { locked: true },
      ...attrs.src && { src: attrs.src }, ...attrs.source && { source: attrs.source },
      ...attrs.to && { to: attrs.to }, ...attrs.bind && { bind: attrs.bind },
      ...attrs.type && { input: attrs.type as Layer["input"] }, ...attrs.component === "true" && { component: true },
      ...kind === "board" && { frame: { x: Number(attrs.x), y: Number(attrs.y), width: Number(attrs.width), height: Number(attrs.height) } },
    });
  }
  const result: Layer[] = [];
  space();
  while (at < input.length) {
    result.push(read(0));
    space();
  }
  if (!result.length) fail();
  if (resources.assets) for (const n of layers(result)) for (const key of ["src", "fill"] as const) {
    const ref = n[key];
    if (ref && Object.hasOwn(resources.assets, ref)) n[key] = String(resources.assets[ref]);
  }
  return result;
}

export function parseSource(jsx: string, doc?: Design) {
  const resources: Resources = {};
  const nodes = parseJsx(jsx, resources);
  const fonts: Op[] = [];
  for (const [face, ref] of Object.entries(resources.fonts ?? {})) {
    const split = face.lastIndexOf(" ");
    const value = resources.assets?.[String(ref)];
    if (split < 1 || typeof value !== "string" || !value.startsWith("data:font/woff2;")) throw new Error("Missing font data.");
    const family = face.slice(0, split), weight = face.slice(split + 1);
    const existing = doc?.fonts[family]?.[weight];
    if (!existing) fonts.push({ type: "font", family, weight, value });
    else if (doc!.assets[existing] !== value) throw new Error("A different font already exists for " + face + ".");
  }
  return { nodes, fonts, tokens: resources.tokens ?? {} };
}

const px = (value: unknown) => typeof value === "string" && /^\d+(\.\d+)?px$/.test(value) ? parseFloat(value) : 0;

function alignText(row: Layer, children: Layer[]) {
  const style = row.style;
  if (style.display !== "flex" || String(style.flexDirection).startsWith("column")) return;
  if (style.flexWrap === "wrap") {
    for (const child of children) {
      const item = child.style;
      if (item.flexDirection === "column" && child.children.some((c) => px(c.style.width))) continue;
      // Paper fits whole pixel advances. Fractional flex bases can pull another word onto the line.
      if (!item.width && !item.minWidth && !item.flex && !item.flexBasis && !item.flexGrow && !item.margin && !item.marginInline && !item.marginRight) {
        item.width = roundedWidth;
      }
    }
  }
  if (style.alignItems !== "baseline" || style.height || children.length < 2) return;
  const first = children[0]!.style;
  if (!px(first.lineHeight) || !children.every(({ kind, style: s }) => kind === "text" && s.fontFamily === first.fontFamily &&
    s.lineHeight === first.lineHeight && px(s.fontSize) && s.flexShrink === 0 && !s.height && !s.margin && !s.marginBlock && !s.marginBottom)) return;
  // In single-line Paper labels a two-pixel type step adds half a pixel to the baseline box.
  const sizes = children.map((c) => px(c.style.fontSize));
  if (Math.max(...sizes) - Math.min(...sizes) === 2) {
    style.height = px(first.lineHeight) + 0.5 + "px";
  }
}

function adaptLayout(root: Layer) {
  for (const n of layers([root])) {
    const s = n.style;
    if (s.boxSizing === "border-box") delete s.boxSizing;
    if (s.overflowWrap === "anywhere") delete s.overflowWrap;
    const w = px(s.width), h = px(s.height);
    if (n.fill && !n.children.length && w && h && s.position !== "absolute") {
      s.aspectRatio = w + " / " + h;
      s.alignSelf ??= "flex-start";
      delete s.height;
    }
    const flow = n.children.filter((c) => c.style.position !== "absolute");
    alignText(n, flow);
    if (w && !flow.length && n.children.length > 1) {
      const percent = (x: number) => Number((x * 100 / w).toFixed(4)) + "%";
      const labels = n.children.filter((c) => c.style.left === "0px" && !c.style.width);
      for (const child of n.children) {
        const item = child.style;
        const left = px(item.left), width = px(item.width);
        const beside = labels.find((c) => left && c.style.top === item.top);
        if (left) item.left = percent(left);
        if (width > 2) item.width = percent(width);
        if (beside && width > 2) {
          const text = layers([beside]).find((c) => c.text);
          const room = Math.min(left, Math.ceil((text?.text.length ?? 0) * px(text?.style.fontSize) * 0.7));
          if (room) {
            item.left = "max(" + room + "px, " + percent(left) + ")";
            item.width = "calc(" + percent(left + width) + " - " + item.left + ")";
          }
        }
      }
    }
    if (s.display !== "flex" || s.flexDirection === "column" || s.flexWrap) continue;
    if (w && px(s.paddingLeft) && flow.every((c) => px(c.style.width))) {
      const content = flow.reduce((total, c) => total + px(c.style.width), 0) + (flow.length - 1) * px(s.gap);
      s.paddingLeft = "clamp(0px, 100% - " + Math.min(content, w - px(s.paddingLeft)) + "px, " + s.paddingLeft + ")";
    }
    if (flow.length < 2) continue;
    if (s.justifyContent === "space-between" && w && flow.every((c) => c.style.display === "flex")) {
      s.flexWrap = "wrap";
      for (const item of flow) item.style.flexShrink ??= 0;
    }
    if (!h && flow.every((c) => c.style.flexDirection === "column" && c.children.some((v) => px(v.style.width)))) {
      s.flexWrap = "wrap";
      for (const item of flow) item.style.width ??= Math.max(...item.children.map((v) => px(v.style.width))) + "px";
    }
    if (!h && flow.some((c) => c.children.some((v) => v.style.whiteSpace === "pre" && px(v.style.width)))) {
      s.flexWrap = "wrap";
      const flexible = flow.filter((c) => !c.style.width && c.style.flexShrink !== 0);
      const gap = s.columnGap ?? s.gap;
      if (!w || flexible.length !== 1 || gap && !px(gap) || Object.keys(s).some((key) => /^(padding|border)/.test(key))) continue;
      const note = flexible[0]!;
      if (note.style.flex || flow.some((c) => c !== note && !px(c.style.width) || Object.keys(c.style).some((key) => key.startsWith("margin")))) continue;
      const room = w - flow.reduce((total, c) => total + px(c.style.width), 0) - (flow.length - 1) * px(gap);
      if (room > 0 && note.children.some((c) => px(c.style.width) > room)) note.style.flexBasis ??= room + "px";
    }
  }
}

export function fullPage(nodes: Layer[]) {
  const root = nodes[0];
  return nodes.length === 1 && root?.kind === "box" && root.style.fontSynthesis === "none" && root.style.overflow === "clip";
}

export function importedBoard(doc: Design, nodes: Layer[], name?: string, width?: number, height?: number) {
  const root = nodes[0];
  if (nodes.length === 1 && root?.frame) return { ...root, name: name || root.name, frame: { ...root.frame, x: artboard(doc, root.name).frame!.x } };
  const fixed = (v: unknown) => typeof v === "string" && /^\d+(?:\.\d+)?px$/.test(v) ? Math.min(maxDimension, Math.ceil(parseFloat(v))) : 0;
  const w = fixed(root?.style.width) || fixed(root?.children[0]?.style.width);
  const h = fixed(root?.style.height);
  if (root && fullPage(nodes)) {
    adaptLayout(root);
    const board = artboard(doc, name || root.name, width ?? (w || 390), height ?? (h || 64));
    const style = { ...root.style };
    delete style.width;
    delete style.height;
    return { ...root, kind: "board" as const, name: board.name, frame: board.frame, style, ...!height && !h && { autoHeight: true } };
  }
  if (!name && w >= 64) {
    const board = artboard(doc, root!.name, Math.min(maxDimension, w + 32), h >= 64 ? Math.min(maxDimension, h + 32) : 844, nodes);
    board.style.padding = 16;
    if (!h) board.autoHeight = true;
    return board;
  }
  return artboard(doc, name ?? "Artboard", width, height, nodes);
}

export const paperImage = (url: string) => /^https:\/\/app\.paper\.design\/file-assets\/[\w-]{1,80}\/[\w-]{1,100}\.(?:jpe?g|png|webp|gif)$/i.test(url);

export function references(nodes: Layer[]) {
  const keys = new Set<string>();
  for (const n of layers(nodes)) {
    const paints = n.vector ? parts(n.vector).flatMap((shape) => Object.values(shape.attrs)) : [];
    for (const value of [...Object.values(n.style), ...paints]) for (const key of tokenNames(value)) keys.add(key);
  }
  return [...keys];
}

function imageRequests(list: Layer[]) {
  const requests = new Map<string, string>();
  for (const n of list) for (const url of [n.src, n.fill]) {
    if (!url || url.startsWith("asset-") || url.startsWith("data:image/")) continue;
    if (!paperImage(url)) throw new Error("Use a Paper file asset or an inline PNG, JPEG, GIF or WebP.");
    if (!requests.has(url)) requests.set(url, n.id);
  }
  if (requests.size > 64) throw new Error("Import up to 64 different Paper images at a time.");
  return requests;
}

function importIds(doc: Design, list: Layer[], paste: boolean) {
  const occupied = new Set(layers(doc.boards).map((n) => n.id));
  const ids = new Map<string, string>();
  for (const n of list) {
    if (ids.has(n.id)) throw new Error("Two imported layers share an ID.");
    const remap = (paste && occupied.has(n.id)) || n.id.includes("@") || n.id.length > 80;
    ids.set(n.id, remap ? layerId() : n.id);
  }
  return ids;
}

export function inspectImport(doc: Design, jsx: string, separate?: boolean) {
  const { nodes, fonts, tokens } = parseSource(jsx, doc);
  const board = nodes[0]?.kind === "board";
  const newBoard = board || (separate ?? fullPage(nodes));
  const incoming = newBoard && (!board || nodes.length === 1) ? [importedBoard(doc, nodes)] : nodes;
  const list = layers(incoming);
  const remote = imageRequests(list).size;
  const ids = importIds(doc, list, true);
  const added = new Set<string>();
  const existing = new Set(Object.values(doc.assets));
  let images = 0, vectors = 0;
  for (const layer of list) {
    layer.id = ids.get(layer.id)!;
    if (layer.vector) vectors++;
    for (const key of ["src", "fill"] as const) {
      const data = layer[key];
      if (!data) continue;
      images++;
      if (data.startsWith("asset-")) continue;
      if (data.startsWith("data:") && !existing.has(data)) added.add(data);
      layer[key] = "asset-1";
    }
  }
  for (const op of fonts) if (op.type === "font" && op.value && !existing.has(op.value)) added.add(op.value);
  const current = usage(doc);
  const total = {
    layers: current.layers + list.length,
    layout: current.layout + bytes(incoming),
    assets: current.assets + [...added].reduce((sum, data) => sum + data.length, 0),
  };
  if (newBoard && doc.boards.length + incoming.length > limits.boards) throw new Error("This page has no room for more artboards.");
  checkCapacity(total);
  const missing = references(nodes).filter((key) => !Object.hasOwn(doc.tokens, key) && !Object.hasOwn(tokens, key));
  return { board, newBoard, missing, remote, images, vectors, count: list.length, total };
}

export async function prepare(doc: Design, nodes: Layer[], values: Style, fetchImage: (url: string, id: string) => Promise<string>, paste = false) {
  const ops: Op[] = [];
  for (const key of references(nodes)) {
    if (Object.hasOwn(doc.tokens, key)) continue;
    const value = values[key] ?? values["--" + key];
    if (value === undefined || value === "") throw new Error("Supply a value for the Paper token --" + key + ".");
    ops.push({ type: "token", key, value: tokenValue(value) });
  }
  const known = new Map(Object.entries(doc.assets).map(([key, value]) => [value, key]));
  const urls = new Map<string, string>();
  const list = layers(nodes);
  const ids = importIds(doc, list, paste);
  const requests = imageRequests(list);
  const queue = [...requests];
  // The open editor can fetch in parallel. Its capture channel serves one request at a time.
  const batch = paste ? 4 : 1;
  for (let i = 0; i < queue.length; i += batch) {
    await Promise.all(queue.slice(i, i + batch).map(async ([url, id]) => {
      const data = await fetchImage(url, id);
      if (!picture.safeParse(data).success) throw new Error("Choose a Paper image smaller than 400 KB.");
      urls.set(url, data);
    }));
  }
  let next = 1;
  for (const n of list) {
    for (const key of ["src", "fill"] as const) {
      const raw = n[key];
      if (!raw || raw.startsWith("asset-")) continue;
      const data = urls.get(raw) ?? raw;
      let ref = known.get(data);
      if (!ref) {
        if (!picture.safeParse(data).success) throw new Error("Use an inline PNG, JPEG, GIF or WebP up to 400 KB.");
        while (doc.assets["asset-" + next]) next++;
        ref = "asset-" + next++;
        ops.push({ type: "asset", ref, data });
        known.set(data, ref);
      }
      n[key] = ref;
    }
  }
  for (const n of list) {
    n.id = ids.get(n.id)!;
    if (n.source) n.source = ids.get(n.source) ?? n.source;
    if (n.to) n.to = ids.get(n.to) ?? n.to;
  }
  checkSize([ops, nodes]);
  return ops;
}
