import { composing, escapes, shortcutKey } from "alto-ui/keys";
import { Add01Icon, ArtboardIcon, CircleIcon, ComputerIcon, Cursor01Icon, Download01Icon, HandIcon, Image01Icon, Layers01Icon, MinusSignIcon, PlayIcon, Redo02Icon, SidebarRightIcon, SmartPhone01Icon, SourceCodeIcon, SquareIcon, Tablet01Icon, TextFontIcon, Undo02Icon } from "@hugeicons/core-free-icons";
import type { LiveWorker } from "@alto-os/sdk";
import { useEarlierChats } from "alto-ui/alto-eyes";
import { pictureOf } from "alto-ui/attach";
import { FileBar } from "alto-ui/file-bar";
import type { HerePerson } from "alto-ui/here";
import { Confirm, CreateTiles, Dialog, FileInput, IconButton, Item, Line, Menu, Notice, Sub, useNarrow } from "alto-ui/kit";
import { Code } from "alto-ui/kit/code";
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { flushSync } from "react-dom";
import type { Viewport } from "../../shared/viewport";
import type { PageEdit } from "../backend/src/store";
import type { State } from "../backend/src/host";
import { Canvas, elementOf } from "./canvas";
import { snapshot } from "./capture";
import { LayerList, type LibrarySection } from "./layers";
import { useDrawing } from "./drawing";
import { useUnsaved } from "alto-ui/use-unsaved";
import { Inspector } from "./inspector";
import { boxAround, isFree, keepPlaces } from "./keep-place";
import { Library } from "./library";
import { apply, artboard, container, drawnAs, duplicate, hasText, layers, locate, make, type Layer, type Op } from "../shared/model";
import { importedBoard } from "../shared/paper-layout";
import { Import } from "./import";
import { exportJsx, fontRules, kitImportNote } from "../shared/output";
import { buildApp, download } from "./project";
import { Preview } from "./render";

const sizes = [
  { name: "iPhone", width: 390, height: 844, icon: SmartPhone01Icon, color: "purple", sketch: "frame" },
  { name: "Tablet", width: 768, height: 1024, icon: Tablet01Icon, color: "blue", sketch: "grid" },
  { name: "Desktop", width: 1440, height: 900, icon: ComputerIcon, color: "orange", sketch: "slides" },
] as const;

const items = [
  make("box", "Container", { style: { display: "flex", flexDirection: "column", gap: 12, padding: 16, minHeight: 72, borderRadius: 12, background: "#f3f4f8" } }),
  make("text", "Text", { text: "Text", style: { fontSize: 18 } }),
  make("button", "Button", { text: "Continue", style: { color: "#ffffff", background: "#23252f", borderRadius: 10, height: 44 } }),
  make("input", "Input", { text: "Email", input: "email", style: { padding: "12px 16px", background: "#ffffff", color: "#161620", borderRadius: 10, border: "1px solid #d8dbe3" } }),
  make("calendar", "Calendar", { text: "Choose a day" }),
  make("date", "Date picker", { text: "Date" }),
  make("popover", "Popover", { text: "More information" }),
];

type Props = {
  children: ReactNode;
  choose: (id: string) => void; manage: (target: string, op: PageEdit, revision?: number) => Promise<boolean>; backup: () => void;
  importPages: (file: File) => Promise<boolean>;
  views: Map<string, Viewport>;
  pageScroll: React.RefObject<number>;
  layersOpen: boolean;
  showLayers: (open: boolean) => void;
  worker: LiveWorker; state: State; selectedIds: string[]; select: (ids: string[]) => void; canEdit: boolean; me?: string;
  people: HerePerson[]; edit: (changes: Op[] | "undo" | "redo", revision?: number) => Promise<boolean>;
  run: (work: () => Promise<unknown>) => Promise<boolean>;
  /** An edit of this page's, or an Undo, Redo or change to the pages, isn't answered. */
  writing: boolean; waiting: boolean;
};
type ModalState =
  | { kind: "import-pages" }
  | { kind: "image"; target?: Layer }
  | { kind: "jsx" }
  | { kind: "preview" }
  | { kind: "code" }
  | { kind: "library"; section: LibrarySection };
const shapes = [
  { name: "Rectangle", icon: SquareIcon, width: 144, height: 96, borderRadius: 8 },
  { name: "Ellipse", icon: CircleIcon, width: 96, height: 96, borderRadius: "50%" },
  { name: "Line", icon: MinusSignIcon, width: "100%", height: 1, borderRadius: 0 },
];

export function Editor({ importPages, views, pageScroll, layersOpen, showLayers, choose, manage, backup, worker, state, selectedIds, select, canEdit, me, people, edit, run, writing, waiting, children }: Props) {
  useDrawing(state);
  const earlier = useEarlierChats(worker.id, "Design");
  const { doc } = state;
  const unsaved = useUnsaved(`design:unsaved:${worker.id}:${state.page}:`);
  const narrow = useNarrow();
  const [width, resize] = useState(innerWidth);
  const [right, showRight] = useState(false);
  /** How often the inspector was asked for its Design tab. */
  const [asked, askDesign] = useState(0);
  const [leftWidth, setLeft] = useState(264);
  const [rightWidth, setRight] = useState(296);
  const [hand, pan] = useState(false);
  const [space, hold] = useState(false);
  /** While Space is held: whether the pointer was pressed since. */
  const dragged = useRef<boolean>(undefined);
  const focusText = useRef<string>(undefined);
  const picked = useRef<string>(undefined);
  const grouping = useRef(false);
  /** Tab was the last key, with no press of the pointer since: Enter is for the button it led to. Once pressed, that button, which Enter presses again. */
  const tabbed = useRef<unknown>(false);
  /** The selected layer as a key was typed in a field, and when. Where somebody deletes that layer, its field goes too: what is typed on isn't read as shortcuts. Nor is it after a double press that led to no field. */
  const typed = useRef<{ layer: string; at: number }>(undefined);
  // An edit answered on another page selects nothing there.
  useEffect(() => () => void (picked.current = undefined), []);
  const [modal, open] = useState<ModalState>();
  const opened = useRef(modal);
  opened.current = modal;
  const [focus, center] = useState<{ id: string }>();
  const [removing, remove] = useState<{ ids: string[]; revision: number }>();
  const [jsx, setJsx] = useState("");
  const [busy, setBusy] = useState(false);
  const all = layers(doc.boards);
  const selected = selectedIds[0] ? all.find((n) => n.id === selectedIds[0]) : undefined;
  const current = selected && locate(doc, selected.id);
  const board = current?.board ?? doc.boards[0];
  const parent = selected && container(selected) ? selected : current?.parent ?? board;
  const components = all.filter((node) => node.component);
  const properties = !!selected && right;
  const split = width >= 1000;
  const left = layersOpen && (!properties || split);
  const leftRoom = left && !narrow ? Math.min(leftWidth, properties ? (width - 360) / 2 : width - 360) + 16 : 0;
  const rightRoom = properties && !narrow ? Math.min(rightWidth, width - leftRoom - 304) + 16 : 0;
  const extraIds = new Set(selectedIds.slice(1));
  const others = current && extraIds.size ? current.siblings.filter((n) => extraIds.has(n.id) && n.id !== selected.id) : [];
  const chosen = selected ? [selected, ...others] : [];
  const ids = chosen.map((n) => n.id);
  const lock = current?.lock ?? others.find((n) => n.locked);
  const close = () => open((now) => (now === modal ? undefined : now));
  // The file hasn't said yet whose step a write on its way leaves. It takes what follows in order, and says why where it can't.
  const undo = !!me && (state.undo === me || writing || waiting);
  const redo = !!me && (state.redo === me || waiting);
  function inspect(on: boolean) {
    showRight(on);
    if (on && !split) showLayers(false);
  }
  /** Answers whether there is a field for it. */
  function toText() {
    const field = document.querySelector<HTMLTextAreaElement>(".panel textarea");
    field?.focus();
    field?.select();
    return !!field;
  }
  /** A layer pressed twice: what is typed next is its text, not shortcuts that add layers. */
  function openText() {
    flushSync(() => inspect(true));
    const words = !!selected && hasText(doc, selected) && drawnAs(doc, selected).kind !== "image";
    if (words && toText()) return;
    if (words) {
      flushSync(() => askDesign((n) => n + 1));
      if (toText()) return;
      // Its text is shared data, or somebody locked it.
      document.querySelector<HTMLElement>(".panel:not(.is-left)")?.focus({ preventScroll: true });
    }
    typed.current = { layer: "pressed twice", at: performance.now() };
  }
  function toggleLayers() {
    if (!split) showRight(false);
    showLayers(!left);
  }
  function pick(id?: string, inspectSelection = !narrow, multi = false) {
    picked.current = id;
    if (multi && id && current?.siblings.some((n) => n.id === id)) {
      const list = ids.includes(id) ? ids.filter((other) => other !== id) : [id, ...ids];
      select(list);
      if (!list.length) showRight(false);
      return;
    }
    select(id ? [id] : []);
    if (id && inspectSelection) inspect(true);
    else if (!id || narrow) showRight(false);
  }
  /** Picks what is pressed on the canvas. Answers with how to put the selection and the panels back. */
  function press(id?: string, multi?: boolean) {
    pick(id, !narrow, multi);
    return () => {
      picked.current = ids[0];
      select(ids);
      showRight(right);
      showLayers(layersOpen);
    };
  }
  function reveal(id: string, multi = false) {
    const owner = !multi && doc.boards.find((b) => b.id === id || layers(b.children).some((c) => c.id === id));
    if (owner && owner.id !== current?.board.id) center({ id: owner.id });
    pick(id, !multi, multi);
  }
  /** An edit as a person means it: a Free layer that moves into another box stays where it is drawn. Where somebody changed the design while it was read, it isn't done: it would undo what they did. */
  const moving = async (ops: Op[], revision = state.revision) => {
    const kept = keepPlaces(doc, ops);
    if (!kept) return edit(ops, revision);
    let done = false;
    await run(async () => (done = await edit(await kept, revision)));
    return done;
  };
  /** Groups or ungroups, which reads the layout first. Pressed again meanwhile, it is the same press. */
  async function regroup(work: () => Promise<void>) {
    if (grouping.current) return;
    grouping.current = true;
    await run(work).finally(() => (grouping.current = false));
  }
  async function group() {
    if (!current?.parent || lock) return;
    const { siblings, parent } = current;
    const ordered = siblings.filter((n) => ids.includes(n.id));
    const around = await boxAround(doc, ordered);
    const box = make("box", "Group", { style: { display: "flex", flexDirection: parent.style.flexDirection ?? "row", gap: parent.style.gap ?? 0, ...around?.style } });
    const start: Op = { type: "insert", node: box, parent: parent.id, index: siblings.indexOf(ordered[0]!) };
    const ops: Op[] = [...around?.ops ?? [], start, ...ordered.map((n) => ({ type: "move" as const, id: n.id, parent: box.id }))];
    await editTo(await keepPlaces(doc, ops) ?? ops, [box.id], true, state.revision);
  }
  async function ungroup() {
    if (!current?.parent || current.node.kind !== "box" || !current.node.children.length || lock) return;
    const { parent, index, node } = current;
    const ops: Op[] = node.children.map((n, i) => ({ type: "move", id: n.id, parent: parent.id, index: index + i }));
    // What was in a Free box never stood in the flow around it, and doesn't come into it now.
    if (isFree(doc, node)) for (const n of node.children) if (!isFree(doc, n)) ops.push({ type: "style", id: n.id, style: { position: "absolute" } });
    ops.push({ type: "remove", id: node.id });
    await editTo(await keepPlaces(doc, ops) ?? ops, [node.children[0]!.id], true, state.revision);
  }
  /** Selects `to`, which `ops` leaves, while the edit is pending. If the edit can't be done here, the selection stays. */
  async function editTo(ops: Op[], to: string[], look = true, revision?: number) {
    const saved = edit(ops, revision);
    try {
      apply(doc, ops);
    } catch {
      return;
    }
    picked.current = to[0];
    select(to);
    const done = await saved;
    if (picked.current !== to[0]) return;
    if (!done) select(ids);
    // Open already, it may have been closed since.
    else if (!right && look) inspect(true);
  }
  async function png() {
    const node = selected ?? board;
    const el = node && elementOf(node.id);
    if (!node || !el) throw new Error("Show a layer before exporting it.");
    const data = await snapshot(el, fontRules(doc), true);
    download(node.name, ".png", new Blob([Uint8Array.from(atob(data), (ch) => ch.charCodeAt(0))], { type: "image/png" }));
  }
  async function add(nodes: Layer[], into: string | null = parent?.id ?? null, ops: Op[] = []) {
    const fromJsx = modal?.kind === "jsx";
    let target = nodes[0]!;
    if (into === null && (target.kind !== "board" || (fromJsx && nodes.length === 1))) {
      target = importedBoard(doc, nodes);
      ops.push({ type: "insert", node: target, parent: null });
    } else for (const node of nodes) ops.push({ type: "insert", node, parent: into });
    if (fromJsx) apply(doc, ops);
    const saved = edit(ops, state.revision);
    if (target.frame) center({ id: target.id });
    pan(false);
    const first = nodes[0]!;
    pick(first.id, !narrow || first.kind === "text");
    if (!await saved) {
      if (picked.current === first.id) pick(selected?.id, properties);
      return false;
    }
    if (modal?.kind === "image" || modal?.kind === "jsx") close();
    if (modal?.kind === "jsx" && (opened.current === modal || opened.current?.kind !== "jsx")) setJsx("");
    return true;
  }
  const create = (s: typeof sizes[number]) => void add([artboard(doc, s.name, s.width, s.height)], null);
  function copy() {
    if (!selected || lock || !current) return;
    const ops = duplicate(doc, current.siblings.map((n) => n.id).filter((id) => ids.includes(id)));
    const duplicated = ops.map((op) => op.node.id);
    if (!selected.frame) duplicated.reverse();
    void editTo(ops, duplicated, !narrow);
    if (selected.frame) center({ id: duplicated[0]! });
    if (narrow) showRight(false);
  }
  const askRemove = () => selected && !lock && remove({ ids, revision: state.revision });
  const chooseImage = (target?: Layer) => open({ kind: "image", target });
  const image = (file: File, target?: Layer) => void run(async () => {
    const src = await pictureOf(file, { side: 1600, asIs: 170000, most: 290000 });
    if (!target) return add([make("image", "Image", { src, text: file.name, style: { width: "100%", borderRadius: 12 } })]);
    const fields = target.kind === "image" ? { src, text: file.name } : { fill: src };
    if (await edit([{ type: "set", id: target.id, fields }], state.revision)) close();
  });
  function insertItem(index: number) {
    const { kind, name, text, style, input } = items[index]!;
    const node = make(kind, name, { text, style, ...input && { input } });
    focusText.current = kind === "text" ? node.id : undefined;
    void add([node]);
  }
  function shape(index: number) {
    const { name, width, height, borderRadius } = shapes[index]!;
    void add([make("box", name, { style: { width, height, borderRadius, background: "#d8dce6", flexShrink: 0 } })]);
  }
  useEffect(() => {
    if (!selected || focusText.current !== selected.id || !properties) return;
    focusText.current = undefined;
    toText();
  }, [selected?.id, properties]);
  useEffect(() => {
    const change = () => resize(innerWidth);
    const release = (e: KeyboardEvent) => {
      if (e.code !== "Space") return;
      // It was for the drag, not for the button that has the focus.
      if (dragged.current) e.preventDefault();
      blur();
    };
    const blur = () => { dragged.current = undefined; hold(false); };
    const press = () => { tabbed.current = false; typed.current = undefined; if (dragged.current === false) dragged.current = true; };
    addEventListener("resize", change);
    addEventListener("keyup", release);
    addEventListener("blur", blur);
    addEventListener("pointerdown", press, true);
    return () => { removeEventListener("resize", change); removeEventListener("keyup", release); removeEventListener("blur", blur); removeEventListener("pointerdown", press, true); };
  }, []);
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      const was = tabbed.current;
      tabbed.current = event.key === "Tab" || (event.key === "Enter" ? (was === true || was === event.target) && event.target : event.key === "Shift" && was);
      const last = typed.current;
      const inField = !!(event.target as Element)?.closest?.("input,textarea");
      const layer = inField ? selected?.id : last && event.timeStamp - last.at < 1000 && !all.some((n) => n.id === last.layer) ? last.layer : undefined;
      typed.current = layer && !event.metaKey && !event.ctrlKey && !["Enter", "Escape", "Tab"].includes(event.key) ? { layer, at: event.timeStamp } : undefined;
      if (typed.current && !inField) return;
      if (event.defaultPrevented || composing(event) || modal || removing || (event.target as Element)?.closest?.("input,textarea,[contenteditable=true],[role=dialog],[role=menu]")) return;
      const mod = event.metaKey || event.ctrlKey;
      const k = shortcutKey(event);
      if (escapes(event)) { if (hand) pan(false); else pick(); return; }
      if (event.code === "Space" && !mod) {
        // Let go without a drag, it presses the button that has the focus.
        if (!(event.target as Element)?.closest?.("button")) event.preventDefault();
        dragged.current ??= false;
        hold(true);
        return;
      }
      if (mod && k === "b") { event.preventDefault(); toggleLayers(); return; }
      if (mod && k === "i" && selected) { event.preventDefault(); inspect(!right); return; }
      if (!mod && !event.altKey && !event.repeat) {
        if (k === "v" || k === "h") return pan(k === "h");
        if (event.code === "Digit1" && event.shiftKey) return center({ id: "" });
        // The row of a selected layer opens the inspector for all of them.
        const pressed = tabbed.current && (event.target as Element).matches('button:not(.design-row[aria-pressed="true"])');
        if (event.key === "Enter" && selected && !pressed) return inspect(true);
        if (canEdit && !lock) {
          // The key itself isn't typed in the field that takes the focus.
          if (k === "t") { event.preventDefault(); return insertItem(1); }
          if (k === "f") return insertItem(0);
          if (k === "r") return shape(0);
          if (k === "o") return shape(1);
          if (k === "l") return shape(2);
        }
      }
      if (!canEdit) return;
      if (mod && k === "z") {
        event.preventDefault();
        if (event.shiftKey ? redo : undo) void edit(event.shiftKey ? "redo" : "undo");
      } else if (mod && k === "g" && current?.parent) {
        event.preventDefault();
        void regroup(event.shiftKey ? ungroup : group);
      } else if (mod && k === "d" && selected) {
        event.preventDefault();
        copy();
      } else if (selected && (k === "delete" || k === "backspace")) {
        event.preventDefault();
        askRemove();
      }
    };
    addEventListener("keydown", key);
    return () => removeEventListener("keydown", key);
  });
  const library = (section: LibrarySection) => { if (narrow) showLayers(false); open({ kind: "library", section }); };
  const presets = sizes.map((s) => <Item key={s.name} icon={s.icon} onSelect={() => create(s)}>{s.name}</Item>);
  const geometry = shapes.map((s, i) => <Item icon={s.icon} key={s.name} onSelect={() => shape(i)}>{s.name}</Item>);
  const insert = <Menu label="Insert" trigger={<IconButton icon={Add01Icon} label="Insert" />}>
    <Sub label="Artboard">{presets}</Sub>
    <Line />
    {items.slice(0, 2).map((item, i) => <Item key={item.kind} onSelect={() => insertItem(i)}>{item.name}</Item>)}
    <Sub label="Shapes">{geometry}</Sub>
    <Item onSelect={() => chooseImage()}>Image…</Item>
    <Sub label="Kit">{items.slice(2).map((item, i) => <Item key={item.kind} onSelect={() => insertItem(i + 2)}>{item.name}</Item>)}</Sub>
    {components.length > 0 && <Sub label="Instance">{components.map((node) => <Item key={node.id} onSelect={() => void add([make("instance", node.name, { source: node.id })])}>{node.name}</Item>)}</Sub>}
    <Line />
    <Item onSelect={() => open({ kind: "jsx" })}>Insert JSX…</Item>
    <Item onSelect={() => open({ kind: "import-pages" })}>Import pages…</Item>
    <Item onSelect={() => open({ kind: "library", section: "Tokens" })}>Tokens and data…</Item>
  </Menu>;

  return <div className="design-workspace" data-tight={width - leftRoom - rightRoom < 685 || undefined} style={{ "--left-room": leftRoom + "px", "--right-room": rightRoom + "px" } as CSSProperties}>
    {!board ? <div className="design-start">
      <h2>{canEdit ? "Choose an artboard to start" : "No artboards yet"}</h2>
      {canEdit && <>
        <CreateTiles label="New artboard" tiles={sizes.map((s) => ({ label: s.name, icon: s.icon, color: s.color, sketch: s.sketch, onClick: () => create(s) }))} />
        <button type="button" className="muted-btn" onClick={() => open({ kind: "jsx" })}>Insert JSX</button>
      </>}
    </div> : <Canvas {...{ state, views, people, selected, focus }} edit={moving} canEdit={canEdit} extra={ids.slice(1)} hand={hand || space} left={leftRoom} right={rightRoom} select={press} inspect={openText} />}
    <FileBar open={{ file: worker.id, people, canEdit, run, items: () => <><Item icon={Download01Icon} onSelect={backup}>Download design</Item>{earlier}</> }}
      left={<>
        {canEdit && (board || undo || redo) && <div className="pill design-history">
          <IconButton icon={Undo02Icon} shortcut="mod+z" label="Undo" disabled={!undo} onClick={() => void edit("undo")} />
          <IconButton icon={Redo02Icon} shortcut="mod+shift+z" label="Redo" disabled={!redo} onClick={() => void edit("redo")} />
        </div>}
        <div className="pill">
          <IconButton icon={Layers01Icon} label="Layers" shortcut="mod+b" on={left} onClick={toggleLayers} />
          {canEdit && insert}
        </div>
      </>}
      right={board && <div className="pill">
        {selected && <IconButton icon={SidebarRightIcon} label="Properties" shortcut="mod+i" on={properties} onClick={() => inspect(!properties)} />}
        <IconButton icon={PlayIcon} label="Preview" onClick={() => open({ kind: "preview" })} />
        <IconButton icon={SourceCodeIcon} label="Export code" onClick={() => open({ kind: "code" })} />
      </div>} />
    {board && <div className="pill design-tools" role="toolbar" aria-label="Canvas tools">
      <IconButton label="Select layers" icon={Cursor01Icon} on={!hand && !space} shortcut="V" onClick={() => pan(false)} />
      <IconButton label="Pan canvas" icon={HandIcon} on={hand || space} shortcut="H" onClick={() => pan(!hand)} />
      {canEdit && <>
        <span className="pill-line" />
        <Menu label="Add artboard" side="top" trigger={<IconButton icon={ArtboardIcon} label="Add artboard" />}>{presets}</Menu>
        <IconButton label="Add container" icon={Layers01Icon} shortcut="F" onClick={() => insertItem(0)} />
        <Menu label="Shapes" side="top" trigger={<IconButton icon={SquareIcon} label="Shapes" />}>{geometry}</Menu>
        <IconButton label="Add text" icon={TextFontIcon} shortcut="T" onClick={() => insertItem(1)} />
        <IconButton label="Insert image" icon={Image01Icon} onClick={() => chooseImage()} />
      </>}
    </div>}
    {left && <LayerList pageScroll={pageScroll} pages={state.pages} page={state.page} revision={state.revision} manage={canEdit ? manage : undefined}
      choose={(id) => { if (narrow) showLayers(false); choose(id); }} doc={doc} chosen={ids} width={leftRoom ? leftRoom - 16 : 264} size={setLeft} pick={reveal} edit={canEdit ? moving : undefined} close={() => showLayers(false)} library={library} insert={(node) => void add([node])} />}
    {properties && selected && <Inspector unsaved={unsaved} asked={asked} node={selected} doc={doc} edit={edit} editTo={editTo} select={reveal}
      selected={chosen} canEdit={canEdit} lock={lock} width={rightRoom ? rightRoom - 16 : 296} size={setRight}
      group={() => void regroup(group)} ungroup={() => void regroup(ungroup)} picture={() => chooseImage(selected)}
      savePng={() => void run(png)} code={() => open({ kind: "code" })} close={() => inspect(false)} duplicate={copy} remove={askRemove} library={library} />}
    {canEdit && modal?.kind === "library" && <Library start={modal.section} doc={doc} node={selected} edit={edit} close={close} />}
    {canEdit && modal?.kind === "import-pages" && <Dialog open onOpenChange={(v) => !v && close()} title="Import pages" about="Add a downloaded Design JSON file. Each page is added separately. Existing pages stay in place.">
      <FileInput label="Design JSON" accept={["application/json"]} value={[]} onChange={([file]) => {
        if (file && !busy) { setBusy(true); void importPages(file).then((ok) => { if (ok) close(); }).finally(() => setBusy(false)); }
      }} />
    </Dialog>}
    {canEdit && modal?.kind === "image" && <Dialog open onOpenChange={(v) => !v && close()} title={modal.target ? "Replace image" : "Insert an image"}>
      <FileInput label="Image" accept={["image/png", "image/webp", "image/jpeg", "image/gif"]} value={[]} onChange={([file]) => file && image(file, modal.target)} />
    </Dialog>}
    {canEdit && modal?.kind === "jsx" && <Import doc={doc} parent={parent} jsx={jsx} change={setJsx} close={close} insert={(nodes, ops, separate) => add(nodes, separate ? null : parent?.id ?? null, ops)} />}
    {board && modal?.kind === "preview" && <Dialog open title={board.name} width={1490} onOpenChange={(v) => !v && close()}><Preview doc={doc} board={board} /></Dialog>}
    {board && modal?.kind === "code" && (() => {
      const code = exportJsx(doc, selected ?? board);
      const note = kitImportNote(code);
      return <Dialog open title="Export React" width={740} about={"Copy " + (selected ?? board).name + " or download the full " + board.name + " prototype with linked screens."} onOpenChange={(v) => !v && close()}
        foot={<><button type="button" className="outline-btn" onClick={() => void run(png)}>Download PNG</button><button type="button" className="solid-btn" disabled={busy} onClick={() => {
          setBusy(true);
          void run(() => buildApp(doc, board)).finally(() => setBusy(false));
        }}>{busy ? "Building…" : "Build as app"}</button></>}>
        <div className="design-form">
          {note && <Notice title={note} />}
          <div className="design-code"><Code title="App.jsx" language="jsx" code={code} /></div>
        </div>
      </Dialog>;
    })()}
    {children}
    <Confirm open={!!removing && canEdit} onOpenChange={(v) => !v && remove(undefined)} title={removing && removing.ids.length > 1 ? "Delete " + removing.ids.length + " layers?" : "Delete this layer?"} action="Delete" onAction={() => {
      if (removing) void edit(removing.ids.map((id) => ({ type: "remove", id })), removing.revision);
      remove(undefined);
    }}>This removes the layer and its contents for everyone in the file.</Confirm>
  </div>;
}
