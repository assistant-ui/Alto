// Ask Alto, an assistant's chat (assistant.ts), after aiellie.apps' Decks (its chat.tsx): a bubble in the window's lower
// right corner, and once it is pressed a card of glass there, after Registry's Chat panel: its eyes over the chat's name, what was said in bubbles, and a field to write in. What is said is the
// assistant's, so the card goes on where it was left, and the bubble says when it works or has answered meanwhile. What
// it is about, what to ask it first and what an "@" offers are the app's (Pages, Registry, Baseline, Design), and it goes by
// the app's name (app-name.ts), as Alto's own assistant beside it is the one called Ask Alto. An app that says `more` has the whole of it: the
// chats from before in its title's menu, a menu of how it answers, and a card that is dragged anywhere, by its edges to another size, or is a panel beside the page.
import { alto } from "@alto-os/sdk";
import { Add01Icon, ArrowDownRight01Icon, ArrowUp02Icon, BrainIcon, Cancel01Icon, CpuIcon, Delete02Icon, HandGrabIcon, Image01Icon, Mic01Icon, MinusSignIcon, PencilEdit02Icon, PictureInPictureOnIcon, PreferenceHorizontalIcon, SidebarRightIcon, StopIcon, Tick02Icon, Upload01Icon } from "@hugeicons/core-free-icons";
import { Fragment, lazy, memo, Suspense, useEffect, useLayoutEffect, useRef, useState, type ComponentProps, type CSSProperties, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import { isBusy, nameOfChat, useAssistant, type Assistant, type Given, type Part, type Turn } from "./assistant";
import { agoShort } from "./ago";
import { useAppName } from "./app-name";
import { assistantLook, MAKERS, MODELS, setAssistantLook, THINKING, useAssistantLook, type AssistantLook } from "./assistant-look";
import { ACCEPT, attach } from "./attach";
import { canDictate, dictate } from "./dictate";
import { errorText } from "./error-text";
import { commitFirst, composing, escapes } from "./keys";
import { AgentDots, Bubbles, ComposerFiles, cx, Glass, Icon, IconButton, Item, keep, Line, Menu, Notice, PanelSize, StripeMeter, Sub, Tip, Trace, TraceStep, type ComposerFile } from "./kit";
import { Float, linkIcon, menuKey, useAt, type SignRow } from "./kit/sign-menu";
import { useFoot } from "./use-foot";
import "./ask-alto.css";

/** The highest the field gets before it scrolls. */
const FIELD = 132;

/** What an "@" in the field offers. */
export type Offers = {
  rows: SignRow[];
  /** The tab it is on: another starts at the first row. */
  tab: string;
  /** Goes to a tab further on, or back. */
  next: (by: number) => void;
  /** There is something to show: a tab may be empty while another isn't. */
  any: boolean;
  /** Its rows are on their way: the menu waits for them. */
  waiting?: boolean;
  menu: (at: { at: number; onAt: (row: number) => void; onPick: (row: SignRow) => void; style: CSSProperties }) => ReactNode;
  /** What a row picked puts in the place of the "@", what goes with the message for it, and what else it does. With nothing the menu stays. */
  pick: (row: SignRow, byButton: boolean) => { words?: string; give?: { name: string; read: () => Given | Promise<Given> }; then?: () => void } | undefined;
};
/**
 * `about`: a line on what it is for, over a few things to ask first (`starts`). `placeholder`: the field's. `useOffers`: a
 * hook, what the "@" menu has for what was `typed` after it (undefined: it is closed), `first` before the rest. Without it an
 * "@" is only a sign, and the plus picks files.
 */
type Words = { about: string; starts: string[]; placeholder: string };
type UseOffers = (typed: string | undefined, first: SignRow[]) => Offers;
const NOTHING: Offers = { rows: [], tab: "", next: () => {}, any: false, menu: () => null, pick: () => undefined };
const useNothing: UseOffers = () => NOTHING;

/** The whole of it. `panel`: there is room for a panel beside the page, this wide (as its look has it, or PANEL), and `most` at the most. `menu`: the app's own rows in the menu of how it answers. */
type More = { panel?: { width: number; most: number }; menu?: ReactNode };
/** How wide it is as a panel, until somebody drags its edge. */
export const PANEL = 344;
/** Whether the chat is open as a panel, which the page leaves its room. `room`: there is some for it. */
export function useDocked(assistant: Assistant, room: boolean): boolean {
  const open = useAssistant(assistant, (a) => a.open);
  const { panel } = useAssistantLook();
  return open && room && !!panel;
}

export const AskAlto = memo(function AskAlto({ assistant, about, starts, placeholder, useOffers = useNothing, more }: { assistant: Assistant; useOffers?: UseOffers; more?: More } & Words) {
  const open = useAssistant(assistant, (a) => a.open);
  const said = useAssistant(assistant, (a) => a.turns.length > 0);
  const busy = useAssistant(assistant, (a) => a.turns.some(isBusy));
  const news = useAssistant(assistant, (a) => a.news);
  // Without the name for the moment before it is read.
  const app = useAppName();
  const name = `Ask ${app}`.trim();
  // The keyboard goes where the chat's new shape is, after a key; a press of the mouse leaves it be.
  const focus = useRef(false);
  const bubble = useRef<HTMLButtonElement>(null);
  const card = useRef<HTMLElement>(null);
  const { at, width, height } = useAssistantLook();
  const docked = useDocked(assistant, !!more?.panel);
  /** A card, with the room to be moved and sized in. */
  const loose = !!more?.panel && !docked;
  const drag = useDrag(card);
  // With nothing said yet it is as high as its words, which keeps it inside a window made smaller (ask-alto.css).
  useLayoutEffect(() => {
    const self = card.current;
    if (!self) return;
    const measure = () => self.style.setProperty("--chat-high", `${self.offsetHeight}px`);
    measure();
    const sizes = new ResizeObserver(measure);
    sizes.observe(self);
    return () => sizes.disconnect();
  }, [open]);
  useLayoutEffect(() => {
    if (!open && focus.current) bubble.current?.focus();
    focus.current = false;
  }, [open]);
  if (!open)
    return (
      <Tip label={busy ? (app ? `${app} is working` : "Working") : name} side="left">
        <AgentDots ref={bubble} pill looking={busy} className="chat-bubble" label={busy ? `${name}: working` : news ? `${name}: answered` : name} onClick={() => assistant.set({ open: true, news: false })}>
          {(busy || news) && <span className="chat-news">{busy && <span className="spin chat-spin" />}</span>}
        </AgentDots>
      </Tip>
    );
  const away = (keys: boolean) => {
    focus.current = keys;
    assistant.set({ open: false });
  };
  const moved = loose && !!at;
  const minimize = <IconButton icon={docked ? Cancel01Icon : MinusSignIcon} label={docked ? "Close" : "Minimize"} side={docked ? "bottom" : "top"} onClick={(e) => away(!e.detail)} />;
  const px = (n?: number) => n && `${n}px`;
  const style = docked ? { "--panel-width": px(more!.panel!.width) } : loose && { "--chat-right": px(at?.right), "--chat-bottom": px(at?.bottom), "--chat-width": px(width), "--chat-height": px(height) };
  return (
    <section
      ref={card}
      className={cx("chat", docked && "is-panel", moved && "is-moved", loose && !!height && "is-tall")}
      style={(style || undefined) as CSSProperties}
      role="dialog"
      aria-label={name}
      onKeyDown={(e) => {
        // A menu opened from it has the first Escape.
        if (!escapes(e) || e.defaultPrevented || (e.target as Element).closest("[popover]")) return;
        e.preventDefault();
        away(true);
      }}
    >
      <Glass frosted className="chat-ground">
        {null}
      </Glass>
      <header className="chat-head" {...(loose && drag.head)}>
        <div>
          {more ? !docked && minimize : said && <IconButton icon={PencilEdit02Icon} label="New chat" side="top" onClick={() => assistant.clear()} />}
          {more?.panel && <IconButton icon={docked ? PictureInPictureOnIcon : SidebarRightIcon} label={docked ? "Float over the page" : "Open as panel"} side={docked ? "bottom" : "top"} onClick={() => setAssistantLook({ panel: !docked })} />}
        </div>
        <div className="chat-who">
          <AgentDots label={app} size={40} looking={busy} />
          {more ? <Chats assistant={assistant} /> : <span className="chat-name">{name}</span>}
        </div>
        <div>
          {loose && <IconButton icon={HandGrabIcon} label="Drag to move" side="top" className="chat-grip" onKeyDown={drag.step} />}
          {(!more || docked) && minimize}
        </div>
      </header>
      <Messages assistant={assistant} about={about} starts={starts} />
      <Composer assistant={assistant} placeholder={placeholder} useOffers={useOffers} more={more} moved={moved} />
      {docked && <PanelSize name={name} width={more!.panel!.width} usually={PANEL} most={more!.panel!.most} onWidth={(wide) => setAssistantLook({ wide })} />}
      {loose && EDGES.map((edge) => <div key={edge} className="chat-edge" data-edge={edge} aria-hidden {...drag.edge(edge)} />)}
    </section>
  );
});

/** The least there is between the card and the page's edge, and the least it can be made. */
const GAP = 8;
const LEAST = { width: 300, height: 260 };
/** What it is sized by: its sides and its corners, each named by the sides it moves. */
const EDGES = ["n", "e", "s", "w", "ne", "se", "sw", "nw"] as const;

/**
 * The card is dragged by its head, and by an edge to another size, inside the page and beside its panel either way. Two presses on the head put
 * it back in the corner, on an edge back to its usual size. The arrow keys move it from its grip.
 */
function useDrag(card: { current: HTMLElement | null }) {
  /** Where the pointer took it, and the card and the page as they were then, each side as it is in the window. `aside`: what a panel takes of the page at its right. */
  const held = useRef<{ x: number; y: number; box: DOMRect; page: DOMRect; aside: number }>(undefined);
  const to = useRef<Partial<AssistantLook>>(undefined);
  const rooms = () => ({ box: card.current!.getBoundingClientRect(), page: (card.current!.offsetParent ?? document.documentElement).getBoundingClientRect(), aside: parseFloat(getComputedStyle(card.current!).getPropertyValue("--chat-aside")) || 0 });
  const within = (n: number, least: number, most: number) => Math.round(Math.max(least, Math.min(n, most)));
  const start = (e: PointerEvent<HTMLElement>) => {
    if (e.button || !e.isPrimary) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    held.current = { x: e.clientX, y: e.clientY, ...rooms() };
    card.current!.dataset.held = "";
  };
  const end = () => {
    if (!held.current) return;
    held.current = undefined;
    delete card.current?.dataset.held;
    if (to.current) setAssistantLook(to.current);
    to.current = undefined;
  };
  /** On the card itself: nothing in it is drawn again for each step. */
  const show = (now: Partial<AssistantLook>) => {
    to.current = now;
    const self = card.current!;
    if (now.at) self.classList.add("is-moved");
    if (now.height) self.classList.add("is-tall");
    for (const [name, n] of [["right", now.at?.right], ["bottom", now.at?.bottom], ["width", now.width], ["height", now.height]] as const) if (n !== undefined) self.style.setProperty(`--chat-${name}`, `${n}px`);
  };
  const by = (dx: number, dy: number, { box, page, aside } = rooms()) => ({
    at: { right: within(page.right - box.right - dx, aside + GAP, page.width - box.width - GAP), bottom: within(page.bottom - box.bottom - dy, GAP, page.height - box.height - GAP) },
  });
  const ends = { onPointerUp: end, onPointerCancel: end };
  return {
    head: {
      onPointerDown: (e: PointerEvent<HTMLElement>) => void ((e.target as Element).closest("button:not(.chat-grip)") || start(e)),
      onPointerMove: (e: PointerEvent<HTMLElement>) => void (held.current && show(by(e.clientX - held.current.x, e.clientY - held.current.y, held.current))),
      onDoubleClick: (e: { target: EventTarget }) => !(e.target as Element).closest("button:not(.chat-grip)") && setAssistantLook({ at: undefined }),
      ...ends,
    },
    step: (e: KeyboardEvent) => {
      const way = { ArrowLeft: [-16, 0], ArrowRight: [16, 0], ArrowUp: [0, -16], ArrowDown: [0, 16] }[e.key];
      if (!way) return;
      e.preventDefault();
      // There at once, as the next press goes on from where it is drawn.
      const self = card.current!;
      self.dataset.held = "";
      show(by(way[0]!, way[1]!));
      setAssistantLook(to.current!);
      to.current = undefined;
      self.getBoundingClientRect();
      delete self.dataset.held;
    },
    edge: (edge: (typeof EDGES)[number]) => ({
      onPointerDown: start,
      onPointerMove: (e: PointerEvent<HTMLElement>) => {
        if (!held.current) return;
        const { x, y, box, page, aside } = held.current;
        const [dx, dy] = [e.clientX - x, e.clientY - y];
        const now: Partial<AssistantLook> = {};
        if (edge.includes("w")) now.width = within(box.width - dx, LEAST.width, box.right - page.left - GAP);
        if (edge.includes("e")) now.width = within(box.width + dx, LEAST.width, page.right - aside - box.left - GAP);
        if (edge.includes("n")) now.height = within(box.height - dy, LEAST.height, box.bottom - page.top - GAP);
        if (edge.includes("s")) now.height = within(box.height + dy, LEAST.height, page.bottom - box.top - GAP);
        // The side across from the one that is dragged stays where it is.
        const right = page.right - (edge.includes("e") ? box.left + now.width! : box.right);
        const bottom = page.bottom - (edge.includes("s") ? box.top + now.height! : box.bottom);
        if (/[es]/.test(edge) || assistantLook().at) now.at = { right: Math.round(right), bottom: Math.round(bottom) };
        show(now);
      },
      onDoubleClick: () => setAssistantLook({ width: undefined, height: undefined }),
      ...ends,
    }),
  };
}

/** The chat's name, and in its menu a new one and those from before. */
function Chats({ assistant }: { assistant: Assistant }) {
  const name = useAssistant(assistant, (a) => nameOfChat(a.turns));
  const past = useAssistant(assistant, (a) => a.past);
  return (
    <Menu
      label="Chats"
      width={240}
      trigger={
        <button type="button" className="tb chat-name">
          <span>{name ?? "New chat"}</span>
          <Icon name="chevron-down" />
        </button>
      }
    >
      <Item icon={PencilEdit02Icon} onSelect={() => assistant.turnTo()}>
        New chat
      </Item>
      {(name || past.length > 0) && (
        <>
          <Line />
          <div className="menu-label">Chats on this device</div>
          {name && (
            <Item checked onSelect={() => {}}>
              {name}
            </Item>
          )}
          {past.map((talk) => (
            <Item key={talk.id} checked={false} end={agoShort(talk.at)} onSelect={() => assistant.turnTo(talk.id)}>
              {nameOfChat(talk.turns)}
            </Item>
          ))}
        </>
      )}
      {name && (
        <>
          <Line />
          <Item icon={Delete02Icon} danger onSelect={() => assistant.clear()}>
            Delete this chat
          </Item>
        </>
      )}
    </Menu>
  );
}
/** How it answers: its model, how long it thinks, and what the app adds. */
function Options({ menu, moved }: { menu?: ReactNode; moved: boolean }) {
  const look = useAssistantLook();
  return (
    <Menu label="Options" tip="Options" side="top" align="end" width={224} trigger={<button type="button" className="ib" aria-label="Options"><Icon name={PreferenceHorizontalIcon} /></button>}>
      <Sub icon={CpuIcon} label="Models" end={MODELS.find((m) => m.id === look.model)!.name} up width={320} className="chat-models">
        {MAKERS.map((by, i) => (
          <Fragment key={by.name}>
            {i < 2 && (
              <p className="menu-label" aria-hidden>
                {i ? "With your key in AI Gateway" : "In Alto"}
              </p>
            )}
            {by.models.map((m) => (
              <Item key={m.id} media={<Icon name={by.icon} size={18} />} checked={m.id === look.model} end={<StripeMeter label="Capability" value={m.able} color={by.color} />} onSelect={() => setAssistantLook({ model: m.id })}>
                {m.name}
              </Item>
            ))}
          </Fragment>
        ))}
      </Sub>
      <Sub icon={BrainIcon} label="Thinking" end={THINKING.find((t) => t.value === look.thinking)!.name} up width={172}>
        {THINKING.map((t) => (
          <Item key={t.name} checked={t.value === look.thinking} onSelect={() => setAssistantLook({ thinking: t.value })}>
            {t.name}
          </Item>
        ))}
      </Sub>
      {menu}
      {moved && (
        <>
          <Line />
          <Item icon={ArrowDownRight01Icon} onSelect={() => setAssistantLook({ at: undefined })}>
            Back to the corner
          </Item>
        </>
      )}
    </Menu>
  );
}

/** The messages, at the newest words for as long as the person doesn't scroll away from them, going under the head and the field. With none yet, what to ask first. */
function Messages({ assistant, about, starts }: { assistant: Assistant } & Pick<Words, "about" | "starts">) {
  const turns = useAssistant(assistant, (a) => a.turns);
  const box = useRef<HTMLDivElement>(null);
  // A long answer is drawn a moment after its words came (markdown.tsx).
  const foot = useFoot(box, 24);
  const writing = useWriting(turns);
  useEffect(() => void markdown(), []);
  return (
    <div ref={box} className="chat-scroll" {...foot.handlers}>
      <div className="chat-messages" aria-busy={turns.some(isBusy)}>
        <Bubbles label="Messages" messages={turns.length ? turns.flatMap((t) => saidIn(assistant, t, t === turns.at(-1))) : [{ id: "about", text: about }]} typing={writing} />
        {!turns.length && (
          <div className="chat-starts" role="group" aria-label="Things to ask">
            {starts.map((words) => (
              <button key={words} type="button" className="chat-start" onMouseDown={keep} onClick={() => assistant.set({ words })}>
                {words}
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

/** A message and its answer, in bubbles, with what isn't said between them: files, what it did, how it ended. `last`: nothing was said after it, so what it offers to do next can be done. */
function saidIn(assistant: Assistant, { id, words, files, parts, state, error }: Turn, last: boolean): ComponentProps<typeof Bubbles>["messages"] {
  // What it did, one after another, is one list.
  const pieces: (Part | Part[])[] = [];
  for (const part of parts) {
    const before = pieces.at(-1);
    if ("did" in part && Array.isArray(before)) before.push(part);
    else pieces.push("did" in part ? [part] : part);
  }
  const said: ComponentProps<typeof Bubbles>["messages"] = [];
  if (files) said.push({ id: `${id} files`, mine: true, plain: true, text: <ComposerFiles files={files.map(chipOf)} /> });
  if (words) said.push({ id, mine: true, text: <span className="chat-said">{words}</span> });
  pieces.forEach((piece, i) => {
    if (Array.isArray(piece))
      said.push({
        id: `${id} ${i}`,
        plain: true,
        text: <Trace>{piece.map((p, n) => "did" in p && <TraceStep key={n} icon={p.failed ? undefined : Tick02Icon} title={p.did} status={p.failed ? "failed" : undefined} />)}</Trace>,
      });
    else if ("text" in piece && piece.text.trim()) said.push({ id: `${id} ${i}`, text: <Words text={piece.text} /> });
  });
  if (state === "stopped") said.push({ id: `${id} end`, plain: true, text: <p className="chat-quiet">Stopped</p> });
  if (state === "cut")
    said.push({
      id: `${id} end`,
      plain: true,
      text: (
        <div className="chat-more">
          <p className="chat-quiet">It ran out of room before it was done.</p>
          {last && (
            <button type="button" className="outline-btn" onClick={() => assistant.send("Go on")}>
              Go on
            </button>
          )}
        </div>
      ),
    });
  if (error)
    said.push({
      id: `${id} error`,
      plain: true,
      text: (
        <Notice
          tone="problem"
          title={error.message}
          action={
            ["not-configured", "denied", "over-limit"].includes(error.code)
              ? { label: "Open Settings", run: () => void alto.openSettings().catch(() => {}) }
              : last && error.code !== "no-shell"
                ? { label: "Try again", run: () => assistant.again(id) }
                : undefined
          }
        />
      ),
    });
  return said;
}

/** Whether it is at it while nothing else says so: before its first words, and when they stop coming for a second. */
function useWriting(turns: Turn[]): boolean {
  const parts = turns.find(isBusy)?.parts;
  const [quiet, setQuiet] = useState<Part[]>();
  useEffect(() => {
    const timer = setTimeout(() => setQuiet(parts), 1000);
    return () => clearTimeout(timer);
  }, [parts]);
  const last = parts?.at(-1);
  return !!parts && (!last || !("text" in last) || quiet === parts);
}

/** What draws Markdown is a good part of an app's code, so it comes once the chat is open. Until then, and without it, words are drawn as they were written. */
const markdown = () => import("./markdown").then((m) => ({ default: m.Markdown }), () => ({ default: Plain }));
const Markdown = lazy(markdown);
const Plain = ({ text }: { text: string }) => (
  <div className="prose">
    {text.trim().split(/\n{2,}/).map((words, i) => (
      <p key={i}>{words}</p>
    ))}
  </div>
);
const Words = memo(function Words({ text }: { text: string }) {
  return (
    <Suspense fallback={<Plain text={text} />}>
      <Markdown text={text} />
    </Suspense>
  );
});

/** What goes with a message, as the kit shows a file. */
const chipOf = (f: Given, i: number): ComposerFile => ({
  id: String(i),
  name: f.name,
  icon: f.type === "image" ? Image01Icon : f.type === "link" ? linkIcon(f) : undefined,
  image: f.type === "image" ? f.data : f.type === "link" ? f.app.icon : undefined,
});

/** What "@" and the plus offer before the rest: something from this device. */
const UPLOAD: SignRow[] = [{ kind: "upload", label: "Upload a file", icon: Upload01Icon, about: "A picture or text", group: "" }];

/** What is attached, over the field, as tall as its words up to a few lines, between the plus and what dictates and sends, or stops what is being answered. */
function Composer({ assistant, placeholder, useOffers, more, moved }: { assistant: Assistant; placeholder: string; useOffers: UseOffers; more?: More; moved: boolean }) {
  const app = useAppName();
  const words = useAssistant(assistant, (a) => a.words);
  const files = useAssistant(assistant, (a) => a.files);
  const busy = useAssistant(assistant, (a) => a.turns.some(isBusy));
  const field = useRef<HTMLTextAreaElement>(null);
  /** What is still being read, by its name: nothing is sent until it is there. */
  const [reading, setReading] = useState<{ id: string; name: string }[]>([]);
  const waits = useRef(new Set<string>());
  const [problem, setProblem] = useState<string>();
  // With a finger, a field that has the focus brings up the keyboard, over what there is to read.
  useLayoutEffect(() => {
    if (matchMedia("(pointer: fine)").matches && !(assistant.cameBack && document.activeElement !== document.body)) field.current!.focus({ preventScroll: true });
    assistant.cameBack = false;
  }, []);
  useLayoutEffect(() => {
    const el = field.current!;
    let wide: number;
    const fit = () => {
      if (wide === el.clientWidth) return;
      wide = el.clientWidth;
      el.style.height = "0";
      el.style.height = `${Math.min(FIELD, el.scrollHeight)}px`;
    };
    fit();
    // Send comes in beside it, and the chat is made wider or narrower.
    const sizes = new ResizeObserver(fit);
    sizes.observe(el);
    return () => sizes.disconnect();
  }, [words]);
  const give = async (name: string, read: () => Given | Promise<Given>) => {
    setProblem(undefined);
    const id = crypto.randomUUID();
    waits.current.add(id);
    setReading((was) => [...was, { id, name }]);
    // One that was removed meanwhile is nothing any more, nor is what went wrong with it.
    try {
      const file = await read();
      if (waits.current.has(id)) assistant.give(file);
    } catch (e) {
      if (waits.current.has(id)) setProblem(errorText(e));
    }
    leave(id);
  };
  const leave = (id: string) => (waits.current.delete(id), setReading((was) => was.filter((one) => one.id !== id)));
  const add = (list: File[]) => list.forEach((one) => void give(one.name, () => attach(one)));

  // The "@" menu, over the field.
  const picker = useRef<HTMLInputElement>(null);
  const box = useRef<HTMLDivElement>(null);
  // What is said ends over it, however high it is.
  useLayoutEffect(() => {
    const self = box.current!;
    const measure = () => self.parentElement!.style.setProperty("--chat-foot", `${self.offsetHeight}px`);
    measure();
    const sizes = new ResizeObserver(measure);
    sizes.observe(self);
    return () => sizes.disconnect();
  }, []);
  const sign = useAt(field, words, (words) => assistant.set({ words }));
  const { query, put, close } = sign;
  const [row, setRow] = useState(0);
  const offers = useOffers(query?.trim().toLowerCase(), UPLOAD);
  const at = Math.min(row, offers.rows.length - 1);
  useEffect(() => setRow(0), [query, offers.tab]);
  useEffect(() => {
    if (query !== undefined && !offers.any && !offers.waiting) close();
  });
  const pick = (row: SignRow) => {
    if (row.kind === "upload") return put(""), picker.current!.click();
    const picked = offers.pick(row, sign.byButton);
    if (!picked) return;
    put(picked.words ?? "");
    picked.then?.();
    if (picked.give) void give(picked.give.name, picked.give.read);
  };

  // Dictation: what is said goes after what is in the field, until the person types.
  const [hearing, setHearing] = useState<{ stop(): void; drop(): void }>();
  const speak = () => {
    setProblem(undefined);
    setHearing(
      dictate({
        into: field.current!,
        write: (words) => assistant.set({ words }),
        ended: (why) => {
          setHearing(undefined);
          if (why) setProblem(why);
        },
        mayRestart: () => !assistant.busy,
      }),
    );
  };
  useEffect(() => () => hearing?.stop(), [hearing]);

  const ready = !!(words.trim() || files.length) && !reading.length;
  const send = () => {
    if (!ready || busy) return;
    hearing?.drop();
    assistant.send();
  };
  return (
    <div
      ref={box}
      className="chat-write"
      onDragOver={(e) => e.dataTransfer.types.includes("Files") && e.preventDefault()}
      onDrop={(e) => {
        if (!e.dataTransfer.files.length) return;
        e.preventDefault();
        add([...e.dataTransfer.files]);
      }}
    >
      <Float show={query !== undefined && offers.any}>
        {() => {
          const { left, top, width } = box.current!.getBoundingClientRect();
          return offers.menu({ at, onAt: setRow, onPick: pick, style: { left: left + 6, bottom: innerHeight - top + 6, width: width - 12, maxHeight: Math.min(400, top - 14) } });
        }}
      </Float>
      <Glass live frosted className="chat-glass">
        {problem && (
          <p className="chat-problem" role="alert">
            {problem}
          </p>
        )}
        {files.length + reading.length > 0 && (
          <ComposerFiles
            files={[...files.map(chipOf), ...reading.map((one) => ({ ...one, waiting: true }))]}
            onRemove={(id) => (leave(id), assistant.set({ files: files.filter((_, i) => String(i) !== id) }))}
          />
        )}
        <div className="chat-field">
          <input ref={picker} type="file" hidden multiple accept={ACCEPT} onChange={(e) => (add([...e.target.files!]), (e.target.value = ""))} />
          <IconButton icon={Add01Icon} label="Attach" side="top" data-plus aria-expanded={useOffers === useNothing ? undefined : query !== undefined} onClick={useOffers === useNothing ? () => picker.current!.click() : sign.toggle} />
          <textarea
            ref={field}
            rows={1}
            aria-label={app ? `Message to ${app}` : "Message"}
            placeholder={hearing ? "Listening" : placeholder}
            enterKeyHint="send"
            value={words}
            onChange={(e) => sign.typed(e.target)}
            onSelect={(e) => sign.selected(e.currentTarget)}
            onPaste={(e) => {
              if (!e.clipboardData.files.length) return;
              e.preventDefault();
              add([...e.clipboardData.files]);
            }}
            onKeyDown={(e) => {
              if (query !== undefined && offers.any && menuKey(e, { rows: offers.rows, at, onAt: setRow, onPick: pick, onTab: offers.next, onClose: close })) return e.preventDefault();
              if (e.key !== "Enter" || e.shiftKey || composing(e) || commitFirst(e)) return;
              e.preventDefault();
              send();
            }}
          />
          {more && <Options menu={more.menu} moved={moved} />}
          {canDictate && <IconButton swap icon={hearing ? StopIcon : Mic01Icon} label={hearing ? "Stop dictation" : "Dictate"} side="top" className={hearing && "is-hearing"} onClick={hearing ? () => hearing.stop() : speak} />}
          <Tip label={busy ? "Stop" : "Send"} side="top">
            <button type="button" className={busy ? "send is-stop" : "send"} aria-label={busy ? "Stop" : "Send"} aria-disabled={(!busy && !ready) || undefined} onMouseDown={keep} onClick={() => (busy ? assistant.stop() : send())}>
              <Icon name={busy ? StopIcon : ArrowUp02Icon} />
            </button>
          </Tip>
        </div>
      </Glass>
    </div>
  );
}
