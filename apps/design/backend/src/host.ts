import { resource } from "@assistant-ui/tap";
import { canWrite, statewireFile, type AltoClaims, type Sql } from "@alto-os/sdk/statewire";
import { Here, type OpenIn } from "alto-ui/here-host";
import { useState } from "react";
import { StatewireReject, getStateHost, useStatewireCommands, useStatewireState, type StatewireHost } from "statewire/host";
import { tool, toolResult, useMcpServer } from "statewire/mcp";
import { ZodError } from "zod";
import { bytes, drawing, duplicate, limits, locate, maxScreenshot, picture as imageData, uid, type Design, type Op, type Style, type Layer } from "../../shared/model";
import { parseSource, prepare, syntax } from "../../shared/jsx";
import { editable } from "../../shared/jsx-serialize";
import { importedBoard } from "../../shared/paper-layout";
import { exportJsx, kitImportNote } from "../../shared/output";
import { sent } from "../../shared/snapshot";
import { Store, sheet, type Atomic, type Change, type PageEdit, type Receipt } from "./store";
import { fromTable } from "alto-ui/from-table";
import { wholeCommands } from "../../../shared/whole-commands";

type Presence = { selected: string | null; page: string; at: number };
export type Wire = ReturnType<Store["current"]> & {
  drawing: (ReturnType<typeof drawing> & { page: string }) | null;
  here: (OpenIn & Presence)[];
  shot: { ticket: string; user: string; page: string; id: string; revision: number; image?: string } | null;
  preview?: { page: string; doc: Design };
};
export type State = Wire & { page: string; doc: Design };
export type Commands = {
  open(page: string): void;
  readPage(page: string, revision: number): Design;
  /** `after`: the page's write before this one, for one made before that was answered (store.ts save). */
  edit(revision: number | null, changes: Change, request: string, generated?: boolean, page?: string, after?: string): Receipt;
  captured(ticket: string, png: string): boolean;
};

const reject = (message: string) => new StatewireReject(message, { code: "invalid" });
const page = { type: "string", description: "Page ID from list_pages. Defaults to the first page." } as const;
const id = { type: "string", description: "Layer ID from get_tree." } as const;
const revision = { type: "integer", description: "Current revision from get_tree or the last successful write." } as const;
const read = { readOnlyHint: true } as const;
const resources = {
  tokens: { type: "object", additionalProperties: true, description: "Paper variable names mapped to literal values, with or without leading --. Existing tokens win." },
  pictures: { type: "object", additionalProperties: true, description: "Optional inline image data keyed by Paper layer ID. Otherwise open the file in Design to import Paper images." },
} as const;
const source = { type: "object", properties: { page, id, offset: { type: "integer" }, revision }, required: ["id"] } as const;
function chunk(jsx: string, current: number, offset = 0, expected?: number) {
  if (!Number.isSafeInteger(offset) || offset < 0 || offset > jsx.length || (offset && expected !== current)) throw reject("Read from the start or continue with the same revision.");
  let end = Math.min(jsx.length, offset + limits.reply);
  while (new TextEncoder().encode(JSON.stringify(jsx.slice(offset, end))).length > limits.reply) end = offset + Math.floor((end - offset) / 2);
  if (/[\uD800-\uDBFF]/.test(jsx.charAt(end - 1))) end--;
  return { revision: current, jsx: jsx.slice(offset, end), ...end < jsx.length && { nextOffset: end } };
}

const host = resource((store: Store) => {
  const [state, ctl] = useStatewireState<Wire>(() => ({ ...store.current(), here: [], shot: null, drawing: null }));
  const [here] = useState(() => new Here<Presence>((pages) => void (state.here = pages)));
  const [watching] = useState(() => new Map<StatewireHost.Attach, string>());
  const [mounted] = useState(() => new Map<string, number>());
  const doc = (page?: string) => store.page(sheet(state, page));
  function refresh() {
    const host = getStateHost(state)!;
    const visible = new Set(watching.values());
    for (const key of mounted.keys()) if (!visible.has(key) || !state.pages.some((p) => p.id === key)) {
      host.unmount("default", [key]);
      mounted.delete(key);
    }
    for (const p of state.pages) if (visible.has(p.id) && mounted.get(p.id) !== p.slot) {
      host.mount("default", { slot: p.slot, doc: sent(store.snapshot(p)) }, { key: [p.id] });
      mounted.set(p.id, p.slot);
    }
  }
  function watch(attach: StatewireHost.Attach, id: string) {
    const last = watching.get(attach);
    if (last && last !== id) attach.exclude("default", [last]);
    watching.set(attach, id);
    refresh();
    attach.include("default", [id]);
  }
  const [capture] = useState<{ finish?: (png: string) => void }>(() => ({}));
  async function picture(user: string, id: string, revision: number, page: string, image?: string) {
    if (!state.here.some((p) => p.user === user && (image || p.page === page))) throw reject("Open this file in Design first.");
    if (state.shot) throw reject("A picture is in progress. Try again shortly.");
    const data = await new Promise<string>((resolve) => {
      const timer = setTimeout(() => resolve(""), 10000);
      capture.finish = (result) => { clearTimeout(timer); resolve(result); };
      state.shot = { ticket: uid(), id, user, page, revision, ...image && { image } };
    }).finally(() => { state.shot = null; delete capture.finish; });
    if (!data || state.revision !== revision) throw reject("The page changed or did not return a picture. Open it and try again.");
    return data;
  }
  function imported(caller: { auth?: string | null; claims?: unknown }, revision: number, page: string | undefined, nodes: Layer[], tokens = {}, pictures: Record<string, string> = {}) {
    if (!canWrite((caller.claims as AltoClaims).roles)) throw reject("Only editors can import layers.");
    if (state.revision !== revision) throw reject("The design changed. Read it again.");
    const deadline = Date.now() + 45000;
    return prepare(doc(page), nodes, tokens as Style, async (url, id) => {
      if (revision !== state.revision) throw reject("The design changed. Read it again.");
      const known = fromTable(pictures, id);
      if (known) return known;
      if (Date.now() >= deadline) throw reject("Image import timed out. Supply the pictures with the JSX or import fewer at once.");
      return picture(caller.auth!, id, revision, sheet(state, page).id, url);
    });
  }
  const commands = useStatewireCommands(wholeCommands(store, ctl, {
    open(id: string) {
      sheet(state, id);
      watch(this.attach, id);
    },
    readPage(id: string, revision: number) {
      if (state.revision !== revision) throw reject("The file changed. Download it again.");
      return doc(id);
    },
    edit(revision: number | null, changes: Change, request: string, generated?: boolean, page?: string, after?: string) {
      if (!canWrite(this)) throw new StatewireReject("Only owners and editors can change a design.", { code: "forbidden" });
      if (typeof request !== "string" || !/^[\w-]{1,80}$/.test(request)) throw reject("Send an edit ID.");
      try {
        const { saved, receipt } = store.save(this.caller.auth!, request, revision, changes, state, page, after);
        if (saved) {
          Object.assign(state, saved, { drawing: generated && Array.isArray(changes) ? { page: receipt.page, ...drawing(request, changes) } : null });
          refresh();
        }
        return receipt;
      } catch (e) {
        if (e instanceof ZodError) throw reject("Check " + e.issues[0]?.path.join(".") + ". " + e.issues[0]?.message);
        // wholeCommands says a refusal for room.
        if (e instanceof Error && !e.message.startsWith("storage-full: ")) throw reject(e.message);
        throw e;
      }
    },
    captured(ticket: string, png: string) {
      if (!state.shot || state.shot.ticket !== ticket || this.caller.auth !== state.shot.user) return false;
      if (state.shot.image && !canWrite(this)) return false;
      const valid = state.shot.image
        ? imageData.safeParse(png).success
        : typeof png === "string" && png.length <= maxScreenshot && /^iVBORw0KGgo[\w+/]+=*$/.test(png);
      if (!valid) {
        capture.finish?.("");
        return false;
      }
      capture.finish?.(png);
      return true;
    },
  }));
  const mcp = useMcpServer({
    name: "design",
    instructions: "Use list_pages and pass page to target a page, otherwise the first page is used. For long JSX repeat with offset=nextOffset and the returned revision. Read get_tree before writing and use each returned revision for the next edit. A batch is atomic and undoable. Use IDs to preserve other edits. " + syntax,
    tools: {
      list_pages: tool({
        description: "List the ordered pages in this file. Layer IDs belong to one page. Tokens and fonts are shared.",
        parameters: { type: "object", properties: {} }, annotations: read,
        execute: () => ({ revision: state.revision, pages: state.pages.map(({ id, name }) => ({ id, name })) }),
      }),
      edit_page: tool({
        description: "Create a page after page, duplicate with create and copy=true, rename, reorder to a zero based index or delete. Delete needs page. Returns page and revision, after a delete those of a page that is left.",
        parameters: { type: "object", properties: { revision, page, type: { type: "string", enum: ["create", "rename", "reorder", "delete"] }, name: { type: "string" }, index: { type: "integer" }, copy: { type: "boolean" }, request: { type: "string" } }, required: ["revision", "type"], additionalProperties: false },
        annotations: { destructiveHint: true },
        execute: ({ revision, page, request, ...op }, { caller }) => {
          if (!["create", "rename", "reorder", "delete"].includes(op.type)) throw reject("Choose a page operation.");
          // The first page stands in for one left out, and a delete takes all that is on it.
          if (op.type === "delete" && !page) throw reject("Nothing was deleted. Send the page to delete, by its id in list_pages.");
          return commands.as(caller).edit(revision, op as PageEdit, request ?? uid(), false, page);
        },
      }),
      get_selection: tool({
        description: "Your selected layer on the most recently active open page, or null.",
        parameters: { type: "object", properties: {} }, annotations: read,
        execute: (_, { caller }) => {
          const page = state.here.filter((p) => p.user === caller.auth).sort((a, b) => b.at - a.at)[0];
          return { revision: state.revision, page: page?.page ?? state.pages[0]!.id, id: page?.selected ?? null };
        },
      }),
      get_tree: tool({
        description: "Read a page, or with id one layer and what is in it. A page's pictures and fonts are named in assetRefs, a layer's pictures in src and fill. Read one with get_asset.",
        parameters: { type: "object", properties: { page, id } }, annotations: read,
        execute: ({ page, id }) => {
          const item = sheet(state, page);
          const meta = { revision: state.revision, page: item.id };
          const result = store.tree(item);
          const answer = id ? { ...meta, design: locate(result.design, id).node } : { ...meta, ...result };
          // A normal object is repeated as text and structuredContent in the 4 MiB session response.
          if (bytes(answer) <= limits.reply) return answer;
          return toolResult({ content: [{ type: "text", text: "Large design. Read structuredContent or request a layer by ID." }], structuredContent: answer });
        },
      }),
      get_asset: tool({
        description: "Read one image or font data URL from get_tree at its revision.",
        parameters: { type: "object", properties: { page, revision, ref: { type: "string" } }, required: ["revision", "ref"] }, annotations: read,
        execute: ({ page, revision, ref }) => {
          if (revision !== state.revision) throw reject("The design changed. Read it again.");
          return { revision, ref, data: store.readAsset(sheet(state, page), ref) };
        },
      }),
      get_jsx: tool({
        description: "Editable JSX. Continue with offset=nextOffset and revision. Use compact to keep asset references for editing on this page.",
        parameters: { ...source, properties: { ...source.properties, compact: { type: "boolean" } } }, annotations: read,
        execute: ({ page, id, offset, revision, compact }) => {
          const design = compact ? store.tree(sheet(state, page)).design : doc(page);
          return chunk(editable(locate(design, id).node, compact ? {} : design.assets, compact ? undefined : design), state.revision, offset, revision);
        },
      }),
      export_jsx: tool({
        description: "React source with resolved styles, data and linked screens. Continue with offset=nextOffset and revision.",
        parameters: source, annotations: read,
        execute: ({ page, id, offset, revision }) => {
          const design = doc(page);
          const code = exportJsx(design, locate(design, id).node);
          const note = kitImportNote(code);
          return { ...chunk(code, state.revision, offset, revision), ...note && { note } };
        },
      }),
      create_artboard: tool({
        description: "Add an artboard at the right with optional JSX children. Defaults to 390 by 844. Returns inserted IDs and revision.",
        parameters: { type: "object", properties: { page, ...resources, revision, name: { type: "string" }, width: { type: "integer" }, height: { type: "integer" }, jsx: { type: "string" } }, required: ["revision", "name"], additionalProperties: false },
        execute: async ({ page, revision, name, width, height, jsx, tokens, pictures }, { caller }) => {
          const source = jsx ? parseSource(jsx, doc(page)) : { nodes: [], tokens: {}, fonts: [] };
          const ops = await imported(caller, revision, page, source.nodes, { ...source.tokens, ...tokens }, pictures as Record<string, string>);
          const node = importedBoard(doc(page), source.nodes, name, width, height);
          ops.push(...source.fonts);
          return commands.as(caller).edit(revision, [...ops, { type: "insert", parent: null, node }], uid(), true, page);
        },
      }),
      write_jsx: tool({
        description: "Append JSX to container id. To replace a subtree, pass replace=true and edit the result of get_jsx, retaining its root ID. Returns inserted IDs and revision. " + syntax,
        parameters: { type: "object", properties: { page, ...resources, revision, id, jsx: { type: "string" }, replace: { type: "boolean" } }, required: ["revision", "id", "jsx"], additionalProperties: false },
        execute: async ({ page, revision, id, jsx, replace, tokens, pictures }, { caller }) => {
          const { nodes, fonts, tokens: defaults } = parseSource(jsx, doc(page));
          const ops = await imported(caller, revision, page, nodes, { ...defaults, ...tokens }, pictures as Record<string, string>);
          ops.push(...fonts);
          if (!replace) return commands.as(caller).edit(revision, [...ops, ...nodes.map((node) => ({ type: "insert" as const, parent: id, node }))], uid(), true, page);
          const { parent, index } = locate(doc(page), id);
          if (nodes.length !== 1 || nodes[0]!.id !== id) throw reject("Keep the root ID from get_jsx.");
          return commands.as(caller).edit(revision, [...ops, { type: "remove", id }, { type: "insert", parent: parent?.id ?? null, index, node: nodes[0]! }], uid(), true, page);
        },
      }),
      update_styles: tool({
        description: "Patch only named inline styles. Use camelCase keys and null to clear. Returns revision.",
        parameters: { type: "object", properties: { page, revision, id, style: { type: "object", additionalProperties: true } }, required: ["revision", "id", "style"], additionalProperties: false },
        execute: ({ page, revision, id, style }, { caller }) => commands.as(caller).edit(revision, [{ type: "style", id, style: style as Record<string, string | number | null> }], uid(), true, page),
      }),
      set_text: tool({
        description: "Change the text, placeholder or label of one layer. Returns revision.",
        parameters: { type: "object", properties: { page, revision, id, text: { type: "string" } }, required: ["revision", "id", "text"], additionalProperties: false },
        execute: ({ page, revision, id, text }, { caller }) => {
          if (locate(doc(page), id).node.bind) throw reject("This layer uses shared data. Change the value or remove its binding first.");
          return commands.as(caller).edit(revision, [{ type: "set", id, fields: { text } }], uid(), true, page);
        },
      }),
      duplicate: tool({
        description: "Copy subtrees with new IDs. Links to and instances of a layer copied in the same call follow its copy, others the original. Places an artboard to the right. Returns inserted IDs and revision.",
        parameters: { type: "object", properties: { page, revision, ids: { type: "array", items: { type: "string" } } }, required: ["revision", "ids"], additionalProperties: false },
        execute: ({ page, revision, ids }, { caller }) => commands.as(caller).edit(revision, duplicate(doc(page), ids), uid(), true, page),
      }),
      apply: tool({
        description: 'One undoable batch of up to 400 edits. Each is {type:"style",id,style}, {type:"set",id,fields}, {type:"move",id,parent,index} (one with position absolute keeps its left and top, which then count from the new parent: send a style with it), {type:"remove",id}, {type:"insert",parent,node}, {type:"token",key,value}, {type:"data",values}, {type:"convert",id,kind:"text"|"button"|"input"} or {type:"font",family,weight:"500",value:"data:font/woff2;base64,..."} (null to remove). A node matches get_tree. Optional request is a stable retry ID. Returns inserted IDs and revision.',
        parameters: { type: "object", properties: { page, revision, ops: { type: "array", items: { type: "object", additionalProperties: true } }, request: { type: "string" } }, required: ["revision", "ops"], additionalProperties: false },
        annotations: { destructiveHint: true },
        execute: ({ page, revision, ops, request }, { caller }) => commands.as(caller).edit(revision, ops as Op[], request ?? uid(), true, page),
      }),
      get_screenshot: tool({
        description: "PNG of an artboard or layer rendered by your open Design page at this revision. Open it in Alto first.",
        parameters: { type: "object", properties: { page, id }, required: ["id"] }, annotations: read,
        execute: async ({ page, id }, { caller }) => {
          locate(store.tree(sheet(state, page)).design, id);
          const data = await picture(caller.auth!, id, state.revision, sheet(state, page).id);
          return toolResult({ content: [{ type: "image", mimeType: "image/png", data }] });
        },
      }),
    },
  });
  return {
    state, commands, mcp,
    // The first page comes with the state: a command to open it would mark a blank draft as used.
    attaching: (attach: StatewireHost.Attach) => watch(attach, state.pages[0]!.id),
    contextChanged: (_protocol: string, said: Readonly<Record<string, unknown>>, attach: StatewireHost.Attach) =>
      here.came(said, attach, canWrite((attach.caller.claims as AltoClaims).roles), () => ({
        page: typeof said.page === "string" ? said.page : state.pages[0]!.id,
        selected: typeof said.selected === "string" && said.selected.length <= 80 ? said.selected : null, at: Date.now(),
      })),
    detached: (attach: StatewireHost.Attach) => {
      here.left(attach);
      watching.delete(attach);
      refresh();
    },
  };
});

export function designHost(env: unknown, sql: Sql, atomic: Atomic) {
  const store = new Store(sql, atomic);
  return statewireFile(() => host(store), env, sql);
}
