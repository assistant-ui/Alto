import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { IconButton } from "./Button";
import { ChatHello } from "./ChatHello";
import { AltoFace } from "./AltoFace";
import { Menu, MenuItem, MenuLabel } from "./Menu";
import { panelTitle } from "./looks";

const askAiSend = "ask-ai-send [button&.icon-button]:w-7.5 [button&.icon-button]:h-7.5 [button&.icon-button]:bg-solid [button&.icon-button]:text-background disabled:opacity-35";

/**
 * The design system's AskAI, with Alto's face (AltoFace), or the `face` it is given: a face in the corner that opens
 * an assistant in a floating panel. The conversation is the page's to draw (`thread`), as asking and answering are (onSubmit).
 * `docked`, it is that panel alone, filling a pane that opens and closes it (the shell's sidebar, Sidebar.tsx), with
 * the Chat page's greeting and pills (ChatHello.tsx) over the composer it is given.
 */
export function AskAI({ title, name, face = (size) => <AltoFace size={size} />, greeting, suggestions = [], thread, busy, onSubmit, onStop, onNew, chats, onChat, placeholder, docked }: {
  /** What the assistant is called, for people who can't see the critter: the button's name and the panel's. */
  title: string;
  /** The conversation's name, in the panel's head. */
  name: string;
  /** Its face at a size: in the corner and over its greeting. Alto's unless given. */
  face?: (size: number) => ReactNode;
  greeting: ReactNode;
  /** Questions offered under the greeting; picking one sends it. */
  suggestions?: string[];
  /** The conversation, drawn; nothing while nothing was asked. */
  thread: ReactNode;
  /** An answer is on its way: the send button becomes Stop. */
  busy: boolean;
  onSubmit: (text: string) => void;
  onStop: () => void;
  /** Starts a new thread: the conversation is empty again, and an answer on its way is stopped. */
  onNew: () => void;
  /** The conversations kept, the newest first, read when History is pressed; picking one (onChat) shows it here. */
  chats: () => Promise<{ id: string; title: string }[]>;
  onChat: (id: string) => void;
  placeholder: string;
  /** In a pane, not floating: whether the pane is open, what closes it, and its close button's icon. */
  docked?: { open: boolean; onClose: () => void; closeIcon: "sidebar-right" | "cancel-01"; /** Moves it from a modal to the side panel, where it can. */ onDock?: () => void; /** At its foot, in place of the panel's own field. */ composer: ReactNode };
}) {
  const [floating, setOpen] = useState(false);
  const open = docked ? docked.open : floating;
  const [text, setText] = useState("");
  /** History's menu, once its conversations are read. */
  const [history, setHistory] = useState<{ id: string; title: string }[]>();
  const historyButton = useRef<HTMLButtonElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const id = useId();

  const focusField = () => (field.current ?? root.current?.querySelector("textarea"))?.focus();

  const shut = () => {
    if (docked) return docked.onClose();
    if (root.current?.contains(document.activeElement)) root.current.querySelector<HTMLElement>(".ask-ai-trigger")?.focus();
    setOpen(false);
  };
  useEffect(() => {
    if (!open) return;
    focusField();
    // A pane isn't a popup: Escape leaves it open.
    if (docked) return;
    const key = (e: KeyboardEvent) => e.key === "Escape" && !e.defaultPrevented && root.current?.contains(document.activeElement) && shut();
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  }, [open]);
  // The newest line stays in view.
  useEffect(() => {
    if (open && body.current) body.current.scrollTop = body.current.scrollHeight;
  });

  const send = (value: string) => {
    if (busy || !value.trim()) return;
    onSubmit(value.trim());
    setText("");
  };

  const panel = (
    <>
        <div className="ask-ai-head [.chat-side_&]:border-b-0 [.chat-float_&]:[border-bottom-color:color-mix(in_srgb,var(--fg)_8%,transparent)] [.panel_.chat-side_&]:h-[var(--header-h)] [.panel_.chat-side_&]:pt-[var(--safe-top)] [.panel_.chat-side_&]:pr-[max(8px,var(--safe-right))] [.panel_.chat-side_&]:pb-0 [.panel_.chat-side_&]:pl-3 flex-none flex items-center gap-1 h-12 py-0 pr-2 pl-3 border-b border-b-line [&>:first-child]:mr-auto">
          <span className={panelTitle}>{name}</span>
          <IconButton
            ref={historyButton}
            icon="history"
            label="History"
            tip="History"
            size="sm"
            aria-haspopup="menu"
            aria-expanded={!!history}
            onClick={() => (history ? setHistory(undefined) : void chats().then(setHistory, () => setHistory([])))}
          />
          {history && (
            // History's menu: every chat, scrolling past what fits.
            <Menu label="History" anchor={historyButton.current} align="end" width={280} className="ask-ai-history [&.ask-ai-history]:max-h-[min(360px,60vh)] [&.ask-ai-history]:overflow-y-auto" onClose={() => setHistory(undefined)}>
              <MenuLabel>Chats</MenuLabel>
              {history.length === 0 && <MenuItem disabled>No chats yet</MenuItem>}
              {history.map((c) => (
                <MenuItem
                  key={c.id}
                  onClick={() => {
                    onChat(c.id);
                    focusField();
                  }}
                >
                  {c.title}
                </MenuItem>
              ))}
            </Menu>
          )}
          <IconButton
            icon="add-01"
            label="New thread"
            tip="New thread"
            size="sm"
            onClick={() => {
              onNew();
              focusField();
            }}
          />
          {docked?.onDock && <IconButton icon="sidebar-right" label="Open in side panel" tip="Open in side panel" size="sm" onClick={docked.onDock} />}
          <IconButton icon={docked?.closeIcon ?? "cancel-01"} label={docked ? "Close chat" : "Close"} tip={docked ? "Close chat" : "Close"} size="sm" onClick={shut} />
        </div>
        <div ref={body} className="ask-ai-body [.ask-ai-dock[data-empty]_&]:justify-center flex-1 min-h-0 flex flex-col gap-2.5 p-4 overflow-y-auto [scrollbar-width:thin]" aria-live="polite">
          {thread ? (
            thread
          ) : docked ? (
            <ChatHello face={face(56)} greeting={greeting} pills={suggestions.map((s) => ({ label: s, onPick: () => send(s) }))} />
          ) : (
            <div className="ask-ai-empty flex-1 flex flex-col justify-end gap-3">
              {face(56)}
              <p className="ask-ai-greeting m-0 text-[length:20px] leading-[26px] font-book">{greeting}</p>
              <div className="ask-ai-suggestions flex flex-col gap-1.5 [&>button]:py-2 [&>button]:px-3 [&>button]:border-0 [&>button]:rounded-md [&>button]:bg-muted [&>button]:text-ink-secondary [&>button]:[font-family:inherit] [&>button]:text-[length:inherit] [&>button]:[font-weight:inherit] [&>button]:[font-style:inherit] [&>button]:leading-[inherit] [&>button]:text-left [&>button:hover]:bg-accent [&>button:hover]:text-ink [&>button:focus-visible]:[outline:2px_solid_var(--ring)] [&>button:focus-visible]:outline-offset-2">
                {suggestions.map((s) => (
                  <button key={s} type="button" onClick={() => send(s)}>
                    {s}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
        {docked ? docked.composer : (
        <form
          className="ask-ai-foot flex-none flex items-end gap-1 mt-0 mx-3 mb-3 py-1 pr-1 pl-3.5 border border-border rounded-xl focus-within:border-focus-line [&_textarea]:flex-1 [&_textarea]:min-w-0 [&_textarea]:max-h-30 [&_textarea]:py-[5px] [&_textarea]:px-0 [&_textarea]:border-0 [&_textarea]:[outline:none] [&_textarea]:[background:none] [&_textarea]:text-foreground [&_textarea]:[font-family:inherit] [&_textarea]:text-[length:inherit] [&_textarea]:[font-weight:inherit] [&_textarea]:[font-style:inherit] [&_textarea]:leading-[inherit] [&_textarea]:resize-none [&_textarea]:[field-sizing:content] [&_textarea:focus-visible]:[outline:none] [&_textarea:focus-visible]:shadow-none [&_textarea::placeholder]:text-placeholder"
          onSubmit={(e) => {
            e.preventDefault();
            send(text);
          }}
        >
          <textarea
            ref={field}
            rows={1}
            aria-label={placeholder}
            placeholder={placeholder}
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing) return;
              e.preventDefault();
              send(text);
            }}
          />
          {busy ? (
            <IconButton icon="stop" label="Stop" size="sm" className={askAiSend} onClick={onStop} />
          ) : (
            <IconButton icon="arrow-up-02" label="Send" size="sm" className={askAiSend} type="submit" disabled={!text.trim()} />
          )}
        </form>
        )}
    </>
  );
  if (docked) {
    return (
      // Ask AI: a critter in the corner of its positioned parent, and the panel it opens above itself. Docked
      // (.ask-ai-dock), what's in the panel fills its pane instead.
      <div ref={root} className="ask-ai-dock flex-1 min-h-0 flex flex-col text-ink text-body leading-body" data-empty={!thread && !busy ? "" : undefined}>
        {panel}
      </div>
    );
  }

  return (
    <div ref={root} className="ask-ai absolute right-4 bottom-[calc(24px_+_var(--safe-bottom))] z-30 flex flex-col items-end gap-3 max-h-[calc(100%_-_40px_-_var(--safe-bottom))] pointer-events-none text-body leading-body [&>*]:pointer-events-auto" data-open={open ? "" : undefined}>
      <div className="ask-ai-panel flex flex-col w-[min(380px,calc(100vw_-_32px))] h-130 min-h-0 overflow-hidden rounded-xl bg-popover text-ink [box-shadow:0_8px_28px_rgb(0_0_0_/_0.12)] opacity-0 [transform:translateY(8px)] [&.ask-ai-panel]:pointer-events-none [transition:opacity_150ms_ease-out,transform_150ms_ease-out] [.ask-ai[data-open]_&]:opacity-100 [.ask-ai[data-open]_&]:[transform:none] [.ask-ai[data-open]_&]:pointer-events-auto [.ask-ai:not([data-open])_&]:absolute [.ask-ai:not([data-open])_&]:bottom-15 motion-reduce:[transition:none]!" id={id} role="dialog" aria-label={title} inert={!open}>
        {panel}
      </div>
      <button type="button" className="ask-ai-trigger flex-none w-12 h-12 p-0 border-0 rounded-md [background:none] [transition:transform_150ms_ease-in-out] hover:[transform:scale(1.06)] [&.ask-ai-trigger]:active:[transform:scale(0.96)] focus-visible:[outline:2px_solid_var(--ring)] focus-visible:outline-offset-2 motion-reduce:[transition:none]!" aria-label={title} aria-expanded={open} aria-controls={id} onClick={() => (open ? shut() : setOpen(true))}>
        {face(48)}
      </button>
    </div>
  );
}
