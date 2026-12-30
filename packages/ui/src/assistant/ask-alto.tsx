// Ask Alto, an assistant's chat (useAssistant): a bubble in the window's lower right corner, and once it is pressed one line to write in there, on
// glass. A head comes over the line as the person goes to write, and between the two what was said, in bubbles: a press anywhere
// else folds it to the line again, and the head's Minimize puts it back in the corner. What is said is the
// assistant's, so the card goes on where it was left, and the bubble says when it works or has answered meanwhile, as the line does. What
// it is about and what an "@" offers are the app's (Pages, Registry, Baseline, Design, Images), and it goes by
// the app's name (useAppName), as Alto's own assistant beside it is the one called Ask Alto. An app that says `more` has the whole of it: the
// chats from before, what to ask it, a menu of how it answers, and a card that is dragged anywhere, by its edges to another size, or is a panel beside the page.
import { ArrowDownRight01Icon, BubbleChatIcon, Delete02Icon, MinusSignIcon, MoreHorizontalIcon, PencilEdit02Icon, PictureInPictureOnIcon, SidebarRightIcon } from "@hugeicons/core-free-icons";
import { memo, useEffect, useLayoutEffect, useRef, type CSSProperties, type ReactNode } from "react";
import { useAppName } from "../files/app-name";
import { agoShort } from "../text/ago";
import { escapes } from "../input/keys";
import { AgentDots, cx, Glass, IconButton, Item, keep, Line, Menu, PanelSize, Sub, Tip } from "../kit";
import type { SignRow } from "../kit/sign-menu";
import { isBusy, nameOfChat, useAssistant, type Assistant, type Given } from "./assistant";
import { setAssistantLook, useAssistantLook } from "./assistant-look";
import { Composer, useNothing, type More, type UseOffers } from "./composer";
import type { MayRestart } from "./dictate";
import { EDGES, useDrag } from "./drag";
import { Messages } from "./messages";
import "./ask-alto.css";
import "./messages.css";
import "./composer.css";

export type { Suggested } from "./composer";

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
 * `placeholder`: the field's, which says what it is for. `useOffers`: a
 * hook, what the "@" menu has for what was `typed` after it (undefined: it is closed), `first` before the rest. Without it an
 * "@" is only a sign, and the plus picks files.
 */
type Words = { placeholder: string };

/** How wide it is as a panel, until somebody drags its edge. */
export const PANEL = 344;
/** And as a card, where it can be sized. */
const WIDE = 480;
/** Whether the chat is open as a panel, which the page leaves its room. `room`: there is some for it. */
export function useDocked(assistant: Assistant, room: boolean): boolean {
  const open = useAssistant(assistant, (a) => a.open);
  const { panel } = useAssistantLook();
  return open && room && !!panel;
}

/** `mayRestart`: the app's word on what is only on its page (alto-ui/restart has it for an app that says it with onRestart there), asked before the page starts again for the microphone. */
export const AskAlto = memo(function AskAlto({ assistant, placeholder, useOffers = useNothing, more, mayRestart }: { assistant: Assistant; useOffers?: UseOffers; more?: More; mayRestart: MayRestart } & Words) {
  const open = useAssistant(assistant, (a) => a.open);
  const said = useAssistant(assistant, (a) => a.turns.length > 0);
  const slim = useAssistant(assistant, (a) => a.slim);
  const busy = useAssistant(assistant, (a) => a.turns.some(isBusy));
  const news = useAssistant(assistant, (a) => a.news);
  const asking = useAssistant(assistant, (a) => !!a.asking);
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
  /** What was said shows. Else the card is only the line, and its head while the person is in it. */
  const talks = docked || (said && !slim);
  const answered = news && !talks;
  const drag = useDrag(card);
  // How high it is keeps it inside a window made smaller, and as more is said.
  useLayoutEffect(() => {
    const self = card.current;
    if (!self) return;
    const measure = () => self.style.setProperty("--chat-high", `${self.offsetHeight}px`);
    measure();
    const sizes = new ResizeObserver(measure);
    sizes.observe(self);
    return () => sizes.disconnect();
  }, [open]);
  // A press anywhere else folds the card to its line. A panel stands beside the page, so it stays, and so does a change that waits for the person's word.
  const folds = open && !docked && !asking;
  useEffect(() => {
    if (!folds) return;
    const away = (e: PointerEvent) => {
      if (card.current!.contains(e.target as Node)) return;
      assistant.set({ slim: true });
      // What is pressed may leave the focus where it was.
      if (card.current!.contains(document.activeElement)) (document.activeElement as HTMLElement).blur();
    };
    document.addEventListener("pointerdown", away, true);
    return () => document.removeEventListener("pointerdown", away, true);
  }, [folds, assistant]);
  useLayoutEffect(() => {
    if (!open && focus.current) bubble.current?.focus();
    focus.current = false;
  }, [open]);
  if (!open)
    return (
      <Tip label={asking ? "Needs your approval" : busy ? (app ? `${app} is working` : "Working") : name} side="left">
        <AgentDots ref={bubble} pill looking={busy && !asking} className="chat-bubble" label={asking ? `${name}: needs your approval` : busy ? `${name}: working` : news ? `${name}: answered` : name} onClick={() => assistant.show()}>
          {(busy || news) && <span className="chat-news">{busy && !asking && <span className="spin chat-spin" />}</span>}
        </AgentDots>
      </Tip>
    );
  const away = (keys: boolean) => {
    focus.current = keys;
    // It opens as the one line next time, whatever it was.
    setAssistantLook({ panel: false });
    assistant.set({ open: false });
  };
  const moved = loose && !!at;
  const px = (n?: number) => n && `${n}px`;
  const style = docked ? { "--panel-width": px(more!.panel!.width) } : loose && { "--chat-right": px(at?.right), "--chat-bottom": px(at?.bottom), "--chat-width": px(width ?? WIDE), "--chat-height": px(height) };
  return (
    <section
      ref={card}
      className={cx("chat", !talks && "is-slim", docked && "is-panel", moved && "is-moved", loose && !!height && "is-tall")}
      style={(style || undefined) as CSSProperties}
      role="dialog"
      aria-label={answered ? `${name}: answered` : name}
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
      <header className="chat-top">
        <div className="chat-head">
          {/* What it is dragged by, behind its buttons, so a press in its menu drags nothing. The field keeps the focus meanwhile, or the head would go from under the pointer. */}
          <div className={cx("chat-grip", loose && "is-loose")} onMouseDown={keep} {...(loose && drag.head)} />
          <IconButton icon={MinusSignIcon} label="Minimize" side={docked ? "bottom" : "top"} onClick={(e) => away(!e.detail)} />
          <Menu label="Chat" side={docked ? "bottom" : "top"} align="end" width={224} trigger={<IconButton icon={MoreHorizontalIcon} label="More" side={docked ? "bottom" : "top"} />}>
            <Item icon={PencilEdit02Icon} onSelect={() => (more ? assistant.turnTo() : assistant.clear())}>
              New chat
            </Item>
            {more && <Chats assistant={assistant} up={!docked} />}
            {more?.panel && (
              <Item icon={docked ? PictureInPictureOnIcon : SidebarRightIcon} onSelect={() => setAssistantLook({ panel: !docked })}>
                {docked ? "Float over the page" : "Open as panel"}
              </Item>
            )}
            {moved && (
              <Item icon={ArrowDownRight01Icon} onSelect={() => setAssistantLook({ at: undefined })}>
                Back to the corner
              </Item>
            )}
            {more && said && (
              <>
                <Line />
                <Item icon={Delete02Icon} danger onSelect={() => assistant.clear()}>
                  Delete this chat
                </Item>
              </>
            )}
          </Menu>
        </div>
      </header>
      {answered && <span className="chat-news" />}
      {talks && <Messages assistant={assistant} />}
      <Composer assistant={assistant} placeholder={placeholder} useOffers={useOffers} more={more} mayRestart={mayRestart} />
      {docked && <PanelSize name={name} width={more!.panel!.width} usually={PANEL} most={more!.panel!.most} onWidth={(wide) => setAssistantLook({ wide })} />}
      {loose && EDGES.filter((edge) => talks || edge === "e" || edge === "w").map((edge) => <div key={edge} className="chat-edge" data-edge={edge} aria-hidden onMouseDown={keep} {...drag.edge(edge)} />)}
    </section>
  );
});

/** The chats about this file, the one that is here first, to go back to. Nothing with none. */
function Chats({ assistant, up }: { assistant: Assistant; up: boolean }) {
  const name = useAssistant(assistant, (a) => nameOfChat(a.turns));
  const past = useAssistant(assistant, (a) => a.past);
  if (!name && !past.length) return null;
  return (
    <Sub icon={BubbleChatIcon} label="Chats" up={up} width={240}>
      <div className="menu-label">On this device</div>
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
    </Sub>
  );
}
