import { useEffect, useRef, useState, type RefObject } from "react";
import { Skeleton, SkeletonWait } from "../components/SkeletonReveal";
import {
  AttachmentPrimitive,
  AuiIf,
  ComposerPrimitive,
  MessagePrimitive,
  ThreadPrimitive,
  useAui,
  useAuiState,
  type TextMessagePartProps,
  type ToolCallMessagePartProps,
} from "@assistant-ui/react";
import { AppIcon } from "../components/AppIcon";
import { ChatHello } from "../components/ChatHello";
import { IconButton } from "../components/Button";
import { AltoFace } from "../components/AltoFace";
import { Icon } from "../components/Icon";
import { Menu, MenuItem, MenuLabel, MenuSeparator } from "../components/Menu";
import { NARROW, usePanels } from "../components/Panels";
import type { AppSummary } from "../lib/apps";
import { chatModel, CLAUDE_MODELS, GPT_MODELS, type ChatModel } from "../lib/dev-models";
import { someIdeas } from "../lib/dev-ideas";
import type { DevAppSummary } from "../lib/dev-store";
import { hostLabel, unlisted, type HomeFile } from "../lib/files";
import { hostsThat, useFiles } from "../lib/use-files";
import type { StoreItem } from "../lib/use-open-app";
import { toolWords, Why } from "./DevAsk";
import { chatShimmer, pageSkeletonLines, pageSkeletonRow } from "../components/looks";

const chatMic = "chat-mic w-7 h-7 rounded-[50%]";

// On a phone, under a conversation, the text has a row of its own over the buttons, and Add is at that row's start with the rest at its end: beside them it had no room, and broke a letter a line.
const chatAdd = "chat-add w-7 h-7 rounded-[50%] max-desk:[.chat:not([data-empty])_&]:mr-auto";


const chatMsgBody = "chat-msg-body min-w-0 max-w-full text-ink leading-[22.5px] wrap-anywhere [.chat-msg-user_&]:max-w-[min(643px,100%)] [.chat-msg-user_&]:py-2.5 [.chat-msg-user_&]:px-4 [.chat-msg-user_&]:rounded-xl [.chat-msg-user_&]:bg-selected [.chat-msg-user_&]:whitespace-pre-wrap [.chat-msg-assistant_&]:flex-1 [&_p]:mt-0 [&_p]:mx-0 [&_p]:mb-3.5 [&_p]:whitespace-pre-wrap [&>:last-child]:mb-0";

const chatMsg = "chat-msg flex mb-4";

const chatStopGlyph = "chat-stop-glyph block w-2.5 h-2.5 rounded-[2px] bg-current";

const chatStop = "chat-stop [button&.icon-button]:w-7 [button&.icon-button]:h-7 [button&.icon-button]:rounded-[50%] [button&.icon-button]:bg-danger-soft [button&.icon-button]:text-danger [button&.icon-button:hover]:bg-danger-soft [button&.icon-button:hover]:text-danger";

const chatAttachments = "chat-attachments flex flex-wrap gap-1.5 empty:hidden [.chat-composer>&]:pt-0 [.chat-composer>&]:px-0 [.chat-composer>&]:pb-1.5 [.chat:not([data-empty])_.chat-composer>&]:flex-none [.chat:not([data-empty])_.chat-composer>&]:w-full max-desk:[.chat:not([data-empty])_.chat-composer>&]:-order-1 [.chat-msg-user>&]:justify-end";

const chatPick = "chat-pick [&.menu]:w-70 [&.menu]:max-h-[min(380px,calc(100dvh_-_16px))]";

/**
 * /chat: a conversation with Developer's assistant (DevAsk.tsx's useDevAssistant) as a page, drawn with
 * assistant-ui in the design system's parts: Composer (its card on a new thread, its one line under a conversation),
 * Attachment's chip, Message, ToolCall and ThinkingIndicator. A new thread offers requests to try, as pills, and its
 * composer names the model the assistant asks, over a menu of them. The composer's plus opens
 * Apps, Files and the Store as lists: the apps as Home has them (a draft is the app the thread is about), the files
 * as the Files app has them, over the device's own picker, and the store's apps as the App Store has them. The sidebar's Chat starts a new thread here and its Chats lists the others. The
 * app the thread is about (`appId`) runs in the right panel, which opens for it; the conversation stays here.
 */
export function DevChat({ appId, apps, onApp, installed, onInstalled, onFile, store, opening, status, model, onModel, gateway }: {
  appId: string | undefined;
  /** The dev apps, for Apps. */
  apps: DevAppSummary[] | null;
  onApp: (id: string | undefined) => void;
  /** The apps the person has, as Home lists them; a pick opens one in Developer. */
  installed: AppSummary[];
  onInstalled: (id: string) => void;
  /** A pick of one of the person's files opens it in its app. */
  onFile: (file: HomeFile) => void;
  /**
   * The store's apps as the App Store lists them, from the catalog Developer already has (undefined while it loads, an
   * Error when it couldn't, with Try again); missing for a person without the App Store.
   */
  store: { items: StoreItem[] | Error | undefined; retry: () => void } | undefined;
  /** The store apps being added now. */
  opening: string[];
  /** Developer's last word on what it did: how opening a store app or a file went, here where it was asked for. */
  status: string | null;
  /** The model the assistant asks (lib/dev-models.ts), by id. */
  model: string;
  onModel: (model: string) => void;
  /** Whether an app holds the AI gateway role, so GPT models can be picked (useDevAssistant reads it). */
  gateway: boolean;
}) {
  const aui = useAui();
  const empty = useAuiState((s) => s.thread.isEmpty);
  // A few apps to ask for (lib/dev-ideas.ts), others on each visit: a pill sends what its short name stands for.
  const [ideas] = useState(() => someIdeas(4));
  const thread = useAuiState((s) => s.threads.mainThreadId);
  const { isOpen, toggle } = usePanels();
  /** The tray's menu that is open, under its button. */
  const [menu, setMenu] = useState<{ kind: MenuKind; anchor: HTMLElement } | null>(null);
  const toggleMenu = (kind: MenuKind, anchor: HTMLElement) => setMenu((m) => (m?.anchor === anchor ? null : { kind, anchor }));
  /** A list the plus leads to, in its place. */
  const show = (kind: MenuKind) => setMenu((m) => m && { kind, anchor: m.anchor });
  const upload = useRef<HTMLButtonElement>(null);

  // An app that arrives in the thread on screen is shown. On a phone the panel is a sheet over the conversation, so
  // it waits for its toggle.
  const seen = useRef({ thread, appId });
  useEffect(() => {
    const before = seen.current;
    seen.current = { thread, appId };
    if (before.thread === thread && appId && before.appId !== appId && !isOpen("right") && !matchMedia(NARROW).matches) toggle("right");
  });

  return (
    // Developer's Chat: the design system's conversation, in a column down the page. Its parts and their sizes are
    // Base's: Composer, Attachment's chip, Message, ToolCall's row, ThinkingIndicator, ShimmerText and Spinner. The
    // requests a new thread offers are agentbase's pills.
    <ThreadPrimitive.Root className="chat flex-1 min-w-0 min-h-0 flex flex-col text-body leading-body [&:not([data-empty])_:is(.chat-model,_.chat-mic,_.chat-primary)]:order-2" data-empty={empty ? "" : undefined}>
      <ThreadPrimitive.Viewport className="chat-view flex-1 min-h-0 flex flex-col items-center pt-6 px-6 pb-0 overflow-y-auto [&>*]:flex-none [&>*]:w-full [&>*]:max-w-184 [.chat[data-empty]_&]:justify-center [.chat[data-empty]_&]:pb-[calc(24px_+_var(--safe-bottom))] max-desk:pt-4 max-desk:px-4 max-desk:pb-0">
        {empty && (
          <ChatHello face={<AltoFace size={56} />} greeting="What do you want to make?" pills={ideas.map((idea) => ({ label: idea.label, onPick: () => void aui.thread().append(idea.ask) }))} />
        )}
        <ThreadPrimitive.Messages>{({ message }) => (message.role === "user" ? <Asked /> : <Answer />)}</ThreadPrimitive.Messages>
        {/* Under a conversation the composer stays at the foot of the page, over what scrolls behind it. */}
        <ThreadPrimitive.ViewportFooter className="chat-foot sticky bottom-0 flex flex-col items-center mt-auto pt-2 px-0 pb-[calc(24px_+_var(--safe-bottom))] bg-background [.chat[data-empty]_&]:static [.chat[data-empty]_&]:mt-0 [.chat[data-empty]_&]:p-0">
          {/* The composer, and the ghost button that names its model. */}
          <div className="chat-composer-wrap flex flex-col items-center w-full">
          {status && <p className="chat-status w-full max-w-160 mt-0 mx-0 mb-2 text-muted-foreground" role="status">{status}</p>}
          <ChatComposer
            placeholder={empty ? "Describe an app" : "Ask for a change"}
            autoFocus
            model={model}
            onModel={onModel}
            gateway={gateway}
            add={{ open: menu?.kind === "add", onPress: (anchor) => toggleMenu("add", anchor), upload }}
          />
          </div>
        </ThreadPrimitive.ViewportFooter>
      </ThreadPrimitive.Viewport>
      {menu?.kind === "add" && (
        <Menu label="Add" anchor={menu.anchor} onClose={() => setMenu(null)}>
          <MenuItem icon="grid-view" keepOpen onClick={() => show("apps")}>Apps</MenuItem>
          <MenuItem icon="folder-01" keepOpen onClick={() => show("files")}>Files</MenuItem>
          {store && <MenuItem icon="store-01" keepOpen onClick={() => show("store")}>Store</MenuItem>}
        </Menu>
      )}
      {menu?.kind === "apps" && (
        // A list the Chat page's plus leads to (Apps, Files, Store): a menu of a fixed width that scrolls past ten
        // rows or so.
        <Menu label="Apps" anchor={menu.anchor} className={chatPick} onClose={() => setMenu(null)}>
          {!apps?.length && !installed.length && <MenuItem disabled>No apps yet</MenuItem>}
          {installed.length > 0 && <MenuLabel>Installed</MenuLabel>}
          {installed.map((a) => (
            <MenuItem key={a.id} media={<AppIcon name={a.name} icon={a.icon} appKey={a.key} />} onClick={() => onInstalled(a.id)}>
              {a.name}
            </MenuItem>
          ))}
          {!!apps?.length && <MenuLabel>Drafts</MenuLabel>}
          {apps?.map((a) => (
            <MenuItem key={a.id} media={<AppIcon name={a.name} icon={a.icon} appKey={a.id} />} checked={a.id === appId} onClick={() => onApp(a.id === appId ? undefined : a.id)}>
              {a.name}
            </MenuItem>
          ))}
        </Menu>
      )}
      {menu?.kind === "files" && <FilesMenu anchor={menu.anchor} onClose={() => setMenu(null)} onUpload={() => upload.current?.click()} onFile={onFile} />}
      {menu?.kind === "store" && store && <StoreMenu anchor={menu.anchor} onClose={() => setMenu(null)} store={store} opening={opening} />}
    </ThreadPrimitive.Root>
  );
}

/**
 * The design system's Composer over the thread on screen: what is attached, the text, and its bar: the plus, the model
 * the assistant asks over a menu of them, Dictate where the browser can, and Send, or Stop while an answer is on its
 * way. The plus opens the device's file picker, unless the page has a menu for it (`add`), which then presses `upload`.
 * The Chat page's, and the shell sidebar's (components/AltoChat.tsx).
 */
export function ChatComposer({ placeholder, autoFocus, model, onModel, gateway, add }: {
  placeholder: string;
  autoFocus?: boolean;
  model: string;
  onModel: (model: string) => void;
  gateway: boolean;
  add?: { open: boolean; onPress: (anchor: HTMLElement) => void; upload: RefObject<HTMLButtonElement | null> };
}) {
  const running = useAuiState((s) => s.thread.isRunning);
  const listening = useAuiState((s) => s.composer.dictation != null);
  /** The model menu's button, while it is open. */
  const [models, setModels] = useState<HTMLElement | null>(null);
  return (
    // Composer: the card on a new thread, one line under a conversation (two on a phone: the text, then the buttons).
    <ComposerPrimitive.Root className="chat-composer [.chat-float_&]:mt-0 [.chat-float_&]:mx-3 [.chat-float_&]:mb-3 [.chat-float_&]:border-[color-mix(in_srgb,var(--fg)_12%,transparent)] [.chat-float_&]:bg-[color-mix(in_srgb,var(--bg)_45%,transparent)] [.panel_.chat-side_&]:mr-[max(16px,var(--safe-right))] [.panel_.chat-side_&]:mb-[calc(16px_+_var(--safe-bottom))] [.ask-ai-dock_&]:flex-none [.ask-ai-dock_&]:w-auto [.ask-ai-dock_&]:mt-0 [.ask-ai-dock_&]:mx-4 [.ask-ai-dock_&]:mb-4 [.ask-ai-dock_&]:shadow-none relative z-1 flex flex-col w-full max-w-160 min-h-24.5 p-2 border border-line rounded-xl bg-popover [box-shadow:0_1px_2px_#00000008,0_4px_12px_#00000008,0_16px_56px_#0000000a] [.chat:not([data-empty])_&]:[flex-flow:row_wrap] [.chat:not([data-empty])_&]:items-end [.chat:not([data-empty])_&]:gap-[0_8px] [.chat:not([data-empty])_&]:max-w-184 [.chat:not([data-empty])_&]:min-h-11 [.chat:not([data-empty])_&]:p-[7px]">
      {/* What is attached, over the text: Attachment's chips, which wrap. Without any it takes no room. */}
      <div className={chatAttachments}>
        <ComposerPrimitive.Attachments>{() => <Attached remove />}</ComposerPrimitive.Attachments>
      </div>
      <ComposerPrimitive.Input className="chat-input [.chat-composer_&]:block [.chat-composer_&]:flex-1 [.chat-composer_&]:w-full [.chat-composer_&]:min-h-8 [.chat-composer_&]:py-1.5 [.chat-composer_&]:px-1 [.chat-composer_&]:border-0 [.chat-composer_&]:[outline:0] [.chat-composer_&]:rounded-none [.chat-composer_&]:bg-transparent [.chat-composer_&]:shadow-none [.chat-composer_&]:text-ink [.chat-composer_&]:[font-family:inherit] [.chat-composer_&]:text-[length:inherit] [.chat-composer_&]:[font-weight:inherit] [.chat-composer_&]:[font-style:inherit] [.chat-composer_&]:leading-[inherit] [.chat-composer_&]:resize-none [.chat:not([data-empty])_&]:order-1 [.chat:not([data-empty])_&]:[flex:1_0_0] max-desk:[.chat:not([data-empty])_&]:-order-1 max-desk:[.chat:not([data-empty])_&]:[flex:1_0_100%] [.chat:not([data-empty])_&]:w-auto [.chat:not([data-empty])_&]:min-w-0 [.chat:not([data-empty])_&]:min-h-7 [.chat:not([data-empty])_&]:py-1 [.chat:not([data-empty])_&]:px-0" rows={1} maxRows={10} autoFocus={autoFocus} placeholder={placeholder} aria-label="Message" />
      <div className="chat-composer-bar flex-none flex items-center gap-2 h-7 mt-auto [.chat:not([data-empty])_&]:contents">
        {add ? (
          <>
            <IconButton icon="add-01" label="Add" tip="Add" className={chatAdd} aria-haspopup="menu" aria-expanded={add.open} onClick={(e) => add.onPress(e.currentTarget)} />
            {/* The device's file picker, which Files' first row opens. */}
            <ComposerPrimitive.AddAttachment ref={add.upload} hidden tabIndex={-1} aria-hidden />
          </>
        ) : (
          <ComposerPrimitive.AddAttachment asChild>
            <IconButton icon="add-01" label="Attach" tip="Attach" className={chatAdd} />
          </ComposerPrimitive.AddAttachment>
        )}
        <span className="chat-composer-space flex-1 [.chat:not([data-empty])_&]:hidden" />
        <button type="button" className="chat-ghost [:is(.chat,_.ask-ai-dock)_&]:flex-none [:is(.chat,_.ask-ai-dock)_&]:inline-flex [:is(.chat,_.ask-ai-dock)_&]:items-center [:is(.chat,_.ask-ai-dock)_&]:gap-1.5 [:is(.chat,_.ask-ai-dock)_&]:min-w-0 [:is(.chat,_.ask-ai-dock)_&]:max-w-full [:is(.chat,_.ask-ai-dock)_&]:h-7 [:is(.chat,_.ask-ai-dock)_&]:py-0 [:is(.chat,_.ask-ai-dock)_&]:px-2.5 [:is(.chat,_.ask-ai-dock)_&]:rounded-[999px] [:is(.chat,_.ask-ai-dock)_&]:text-ui [:is(.chat,_.ask-ai-dock)_&]:leading-ui [:is(.chat,_.ask-ai-dock)_&]:whitespace-nowrap [:is(.chat,_.ask-ai-dock)_&]:border-0 [:is(.chat,_.ask-ai-dock)_&]:[background:none] [:is(.chat,_.ask-ai-dock)_&]:[transition:background-color_150ms_ease-in-out] [&>span]:overflow-hidden [&>span]:text-ellipsis [:is(.chat,_.ask-ai-dock)_&:hover]:bg-hover [&&.chat-ghost]:[:is(.chat,_.ask-ai-dock)_&[aria-expanded='true']]:bg-hover focus-visible:[outline:2px_solid_var(--ring)] focus-visible:-outline-offset-2 chat-model [:is(.chat,_.ask-ai-dock)_&]:text-muted-foreground [:is(.chat,_.ask-ai-dock)_&]:font-normal [&_.icon]:w-3.5 [&_.icon]:h-3.5" aria-label={`Model: ${chatModel(model).name}`} aria-haspopup="menu" aria-expanded={!!models} onClick={(e) => setModels((m) => (m ? null : e.currentTarget))}>
          <span>{chatModel(model).name}</span>
          <Icon name="arrow-down-01" />
        </button>
        <AuiIf condition={(s) => s.thread.capabilities.dictation}>
          {listening ? (
            <ComposerPrimitive.StopDictation asChild>
              <IconButton label="Stop dictating" tip="Stop dictating" className={`${chatStop} ${chatMic}`}>
                <span className={chatStopGlyph} />
              </IconButton>
            </ComposerPrimitive.StopDictation>
          ) : (
            <ComposerPrimitive.Dictate asChild>
              <IconButton icon="mic-01" label="Dictate" tip="Dictate" className={chatMic} />
            </ComposerPrimitive.Dictate>
          )}
        </AuiIf>
        {running ? (
          <ComposerPrimitive.Cancel asChild>
            <IconButton label="Stop" className={`${chatStop} chat-primary`}>
              <span className={chatStopGlyph} />
            </IconButton>
          </ComposerPrimitive.Cancel>
        ) : (
          <ComposerPrimitive.Send asChild>
            <IconButton icon="arrow-up-02" label="Send" className="chat-send w-7 h-7 rounded-[50%] [button&.icon-button]:bg-ink [button&.icon-button]:text-background [button&.icon-button:hover:not(:disabled)]:text-background [button&.icon-button:hover:not(:disabled)]:bg-solid chat-primary" />
          </ComposerPrimitive.Send>
        )}
      </div>
      {models && <ModelMenu anchor={models} onClose={() => setModels(null)} model={model} onModel={onModel} gateway={gateway} />}
    </ComposerPrimitive.Root>
  );
}

/** An attached file as the design system's Attachment chip: a picture small, or a file's mark, and its name. In the composer it can be taken off. */
function Attached({ remove = false }: { remove?: boolean }) {
  const name = useAuiState((s) => s.attachment.name);
  // A picture not sent yet is its file; once sent, its data: address.
  const file = useAuiState((s) => (s.attachment.type === "image" ? s.attachment.file : undefined));
  const sent = useAuiState((s) => (s.attachment.type === "image" ? s.attachment.content?.flatMap((c) => (c.type === "image" ? [c.image] : []))[0] : undefined));
  const [local, setLocal] = useState<string>();
  useEffect(() => {
    if (!file || sent) return;
    const url = URL.createObjectURL(file);
    setLocal(url);
    return () => URL.revokeObjectURL(url);
  }, [file, sent]);
  const src = sent ?? (file ? local : undefined);

  return (
    // Attachment's chip: a picture small or a file's mark, the name, and in the composer its remove.
    <AttachmentPrimitive.Root className="chat-attachment relative flex-none inline-flex items-center gap-2 min-w-0 max-w-56 h-8 py-0 pr-3 pl-1 rounded-full bg-selected text-ink [animation:chat-attachment-in_150ms_cubic-bezier(0.22,1,0.36,1)_both] [&:has(.chat-attachment-remove)]:pr-1.5 motion-reduce:[animation:none]!">
      <span className="chat-attachment-thumb flex-none flex items-center justify-center w-6 h-6 overflow-hidden rounded-[50%] bg-background text-ink-subtle [&_img]:block [&_img]:w-full [&_img]:h-full [&_img]:object-cover">{src ? <img src={src} alt="" /> : <Icon name="file-01" size={14} />}</span>
      <span className="chat-attachment-name min-w-0 overflow-hidden text-[length:13px] leading-[18px] font-normal text-ellipsis whitespace-nowrap">{name}</span>
      {remove && (
        <AttachmentPrimitive.Remove asChild>
          {/* A 24px target around the 20px mark. */}
          <button type="button" className="chat-attachment-remove relative flex-none inline-flex items-center justify-center w-5 h-5 p-0 border-0 rounded-[50%] [background:none] text-ink-subtle [transition:background-color_150ms_ease-out,color_150ms_ease-out] hover:bg-hover hover:text-ink after:content-[''] after:absolute after:top-1/2 after:left-1/2 after:w-6 after:h-6 after:[translate:-50%_-50%]" aria-label={`Remove ${name}`}>
            <Icon name="cancel-01" size={12} />
          </button>
        </AttachmentPrimitive.Remove>
      )}
    </AttachmentPrimitive.Root>
  );
}

/** What the person asked, in a bubble at the right, under what they attached. */
function Asked() {
  const text = useAuiState((s) => s.message.content.some((p) => p.type === "text" && p.text !== ""));
  return (
    // Message: the person's in a bubble at the right, the assistant's on the page.
    <MessagePrimitive.Root className={`${chatMsg} chat-msg-user flex-col items-end gap-1.5`}>
      <div className={chatAttachments}>
        <MessagePrimitive.Attachments>{() => <Attached />}</MessagePrimitive.Attachments>
      </div>
      {text && (
        <div className={chatMsgBody}>
          <MessagePrimitive.Parts components={{ Text: Plain }} />
        </div>
      )}
    </MessagePrimitive.Root>
  );
}

/** The assistant's turn, on the page: what it said, a row for each tool call, and why it stopped if it failed. */
function Answer() {
  // Nothing on screen is moving: no text is coming in and no tool call is on its way.
  const thinking = useAuiState(({ message }) => {
    const last = message.content[message.content.length - 1];
    return message.status?.type === "running" && (!last || (last.type === "tool-call" && last.result !== undefined));
  });
  return (
    <MessagePrimitive.Root className={`${chatMsg} chat-msg-assistant`}>
      <div className={chatMsgBody}>
        <MessagePrimitive.Parts components={{ Text: Said, tools: { Fallback: ToolRow } }} />
        {thinking && (
          <div className="chat-thinking [&+p]:mt-2.5 flex items-center gap-2 min-w-0 h-7" role="status">
            <span className="chat-shimmer inline-block text-ink-subtle [background:linear-gradient(90deg,var(--ink-subtle)_42%,var(--ink)_50%,var(--ink-subtle)_58%)_100%_0_/_300%_100%_no-repeat] [-webkit-background-clip:text] [background-clip:text] [-webkit-text-fill-color:transparent] [animation:chat-shimmer_2s_linear_infinite,chat-thinking-in_350ms_cubic-bezier(0.22,1,0.36,1)_both] motion-reduce:[animation:none]!">Thinking</span>
          </div>
        )}
        <MessagePrimitive.Error>
          <Why />
        </MessagePrimitive.Error>
      </div>
    </MessagePrimitive.Root>
  );
}

const Plain = ({ text }: TextMessagePartProps) => <>{text}</>;
const Said = ({ text }: TextMessagePartProps) => <p>{text}</p>;

type MenuKind = "add" | "apps" | "files" | "store";

/**
 * The models the assistant can ask: Claude's, which Alto calls itself, and ChatGPT's, which only the AI Gateway app
 * can call with the person's OpenAI key, so they are offered once that app holds the AI gateway role (Settings, Roles).
 */
function ModelMenu({ anchor, onClose, model, onModel, gateway }: { anchor: HTMLElement; onClose: () => void; model: string; onModel: (model: string) => void; gateway: boolean }) {
  const row = (m: ChatModel, off?: boolean) => (
    <MenuItem key={m.id} description={m.description} checked={m.id === model} disabled={off} onClick={() => onModel(m.id)}>
      {m.name}
    </MenuItem>
  );
  return (
    <Menu label="Model" anchor={anchor} align="end" onClose={onClose}>
      <MenuLabel>Claude</MenuLabel>
      {CLAUDE_MODELS.map((m) => row(m))}
      <MenuSeparator />
      <MenuLabel>ChatGPT</MenuLabel>
      {GPT_MODELS.map((m) => row(m, !gateway))}
      {!gateway && <MenuItem disabled>Needs the AI Gateway app with your OpenAI key</MenuItem>}
    </Menu>
  );
}

/** How many of a list a menu holds. */
const ROWS = 40;

/**
 * The person's files as the Files app has them (lib/files.ts), the last opened first: each under its app's icon, with
 * where it is kept. Over them, the device's own picker. The menu is placed again once the files are in, at its new size.
 */
function FilesMenu({ anchor, onClose, onUpload, onFile }: { anchor: HTMLElement; onClose: () => void; onUpload: () => void; onFile: (file: HomeFile) => void }) {
  const tree = useFiles();
  const missing = tree instanceof Error ? undefined : unlisted(tree);
  const loading = !tree || (!(tree instanceof Error) && hostsThat(tree, "loading").length > 0);
  const files = tree && !(tree instanceof Error) ? [...tree.files].sort((a, b) => (b.at ?? 0) - (a.at ?? 0)).slice(0, ROWS) : [];
  return (
    <Menu key={tree ? "in" : "wait"} label="Files" anchor={anchor} className={chatPick} onClose={onClose}>
      <MenuItem icon="upload-01" onClick={onUpload}>Upload from this device</MenuItem>
      {tree instanceof Error && <MenuItem disabled>Couldn&apos;t list your files</MenuItem>}
      {missing && <MenuItem disabled>{missing}</MenuItem>}
      {files.length > 0 && <MenuLabel>Your files</MenuLabel>}
      {files.map((f) => (
        <MenuItem key={f.key} media={<AppIcon name={f.app.name} icon={f.app.icon} appKey={f.app.key} />} description={`${f.app.name} · ${hostLabel(f.host)}`} onClick={() => onFile(f)}>
          {f.title}
        </MenuItem>
      ))}
      {/* Under what is there already, which stays where it is as the rest comes. */}
      {loading && <MenuWait label="Loading your files" />}
    </Menu>
  );
}

/** A picker's rows while they are read: three of them, as skeletons, never words. */
const MenuWait = ({ label }: { label: string }) => (
  <SkeletonWait label={label} className="chat-pick-wait [&_.reveal-skeleton]:flex [&_.reveal-skeleton]:flex-col [&_.reveal-skeleton]:gap-2 pt-1 px-2 pb-2">
    {[120, 88, 104].map((w) => (
      <span key={w} className={pageSkeletonRow}>
        <Skeleton width={24} height={24} radius="var(--radius-sm)" />
        <span className={pageSkeletonLines}>
          <Skeleton width={w} />
          <Skeleton width={w * 0.6} />
        </span>
      </span>
    ))}
  </SkeletonWait>
);

/** The store's apps as the App Store has them (useOpenApp's storeList): one opens its copy here, and is added first when there is none. */
function StoreMenu({ anchor, onClose, store, opening }: { anchor: HTMLElement; onClose: () => void; store: { items: StoreItem[] | Error | undefined; retry: () => void }; opening: string[] }) {
  const { items, retry } = store;
  return (
    <Menu key={items ? "in" : "wait"} label="Store" anchor={anchor} className={chatPick} onClose={onClose}>
      {!items && <MenuWait label="Loading the store" />}
      {items instanceof Error && <MenuItem disabled description={items.message}>Couldn&apos;t load the store</MenuItem>}
      {items instanceof Error && <MenuItem icon="refresh" keepOpen onClick={retry}>Try again</MenuItem>}
      {Array.isArray(items) && !items.length && <MenuItem disabled>Nothing in the store yet</MenuItem>}
      {(Array.isArray(items) ? items : []).map(({ app, added, description, open }) => (
        <MenuItem
          key={app.id}
          media={<AppIcon name={app.name} icon={app.icon} appKey={app.id} />}
          description={opening.includes(app.id) ? "Opening…" : `${added ? "Added · " : ""}${description ?? ""}`}
          disabled={opening.includes(app.id)}
          // Open while it's added, so "Opening…" shows; how it went shows over the composer.
          keepOpen
          onClick={open}
        >
          {app.name}
        </MenuItem>
      ))}
    </Menu>
  );
}

/** What a tool was given or gave back, as ToolCall shows it: a string as it is, anything else as indented JSON. */
function Code({ title, value }: { title: string; value: unknown }) {
  return (
    // CodeBlock, small: a title over what it holds.
    <div className="chat-code min-w-0 overflow-hidden border border-line rounded-lg bg-popover text-ink [&_pre]:max-h-48 [&_pre]:m-0 [&_pre]:pt-0 [&_pre]:px-4 [&_pre]:pb-4 [&_pre]:overflow-auto [&_pre]:not-italic [&_pre]:font-normal [&_pre]:text-caption [&_pre]:leading-ui [&_pre]:font-mono [&_pre]:whitespace-pre [&_pre]:[tab-size:2] [&_pre:focus-visible]:[outline:2px_solid_var(--ring)] [&_pre:focus-visible]:-outline-offset-2">
      <div className="chat-code-title flex items-center h-9 py-0 px-4 text-muted-foreground not-italic font-normal text-caption leading-caption font-mono">{title}</div>
      <pre tabIndex={0}>{typeof value === "string" ? value : JSON.stringify(value, null, 2)}</pre>
    </div>
  );
}

/**
 * A tool call as the design system's ToolCall: its state, what it does and to what, opening to what it was sent and
 * what came back. One that failed starts open, on why. A plan's steps show under its row. A stopped answer leaves the
 * call struck out.
 */
function ToolRow({ toolName, args, result, isError, status }: ToolCallMessagePartProps) {
  const words = toolWords(toolName, args);
  const state = result !== undefined ? (isError ? "failed" : "done") : status.type === "running" ? "running" : "cancelled";
  const [chosen, setChosen] = useState<boolean>();
  const open = chosen ?? state === "failed";
  // What it holds can be a whole file: drawn once it is first opened, and kept while it closes.
  const [drawn, setDrawn] = useState(open);
  if (open && !drawn) setDrawn(true);
  const steps = toolName === "plan" && Array.isArray(args.steps) ? (args.steps as unknown[]).filter((s): s is string => typeof s === "string") : [];
  return (
    // ToolCall: a row of its state, what the call does and to what, opening to what it was sent and what came back.
    <div className="chat-tool [&+p]:mt-2.5 flex flex-col min-w-0 text-ink-subtle leading-body" data-state={state}>
      <button type="button" className="chat-tool-trigger [.chat_&]:flex [.chat_&]:items-center [.chat_&]:gap-2 [.chat_&]:min-w-0 [.chat_&]:h-7 [.chat_&]:w-fit [.chat_&]:max-w-full [.chat_&]:rounded-md [.chat_&]:border-0 [.chat_&]:p-0 [.chat_&]:[background:none] [.chat_&]:text-inherit [.chat_&]:[font-family:inherit] [.chat_&]:text-[length:inherit] [.chat_&]:[font-weight:inherit] [.chat_&]:[font-style:inherit] [.chat_&]:leading-[inherit] [.chat_&]:text-left [.chat_&]:[transition:color_150ms_ease-in-out] [.chat_&:hover]:text-muted-foreground focus-visible:[outline:2px_solid_var(--ring)] focus-visible:outline-offset-2 [.chat-tool[data-state='failed']_&]:text-danger" aria-expanded={open} onClick={() => setChosen(!open)}>
        <span className="chat-tool-state flex-none inline-flex items-center justify-center w-4 h-4 [.chat-tool[data-state='done']_&]:text-success">{state === "running" ? <span className="chat-spinner inline-block w-3.5 h-3.5 border-[1.5px] border-muted-foreground [border-right-color:transparent] rounded-[50%] [animation:chat-spin_1s_linear_infinite] motion-reduce:[animation-duration:1.6s]" role="img" aria-label="Running" /> : <Icon name={state === "done" ? "tick-02" : state === "failed" ? "alert-02" : "cancel-01"} />}</span>
        <span className="chat-tool-label min-w-0 overflow-hidden text-ellipsis whitespace-nowrap [.chat-tool[data-state='cancelled']_&]:line-through">
          {state === "running" ? <span className={chatShimmer}>{words.doing}</span> : state === "failed" ? words.failed : state === "done" ? words.done : words.doing} <span className="chat-tool-name text-muted-foreground not-italic font-medium text-ui leading-body font-mono [.chat-tool[data-state='failed']_&]:text-danger [&.chat-tool-name]:[.chat-tool[data-state='cancelled']_&]:text-inherit">{words.what}</span>
        </span>
        <span className="chat-tool-chevron flex-none inline-flex opacity-70 [transition:transform_250ms_cubic-bezier(0.16,1,0.3,1)] [[aria-expanded='true']>&]:[transform:rotate(90deg)] motion-reduce:[transition:none]!">
          <Icon name="arrow-right-01" size={14} />
        </span>
      </button>
      {/* The panel's height follows what it holds: a grid row from none to all of it. */}
      <div className="chat-tool-panel grid grid-rows-[0fr] [transition:grid-template-rows_250ms_cubic-bezier(0.16,1,0.3,1)] [.chat-tool-trigger[aria-expanded='true']+&]:grid-rows-[1fr] [&>div]:min-h-0 [&>div]:overflow-hidden motion-reduce:[transition:none]!" inert={!open}>
        <div>
          {drawn && (
            <div className="chat-tool-detail flex flex-col gap-2 min-w-0 mt-1 mr-0 mb-2 ml-[7.5px] pl-4 border-l border-l-line">
              {isError && (
                <div className="chat-tool-error py-2 px-3 rounded-md bg-danger-soft text-danger not-italic font-normal text-ui leading-body font-mono wrap-anywhere">
                  <div className="chat-tool-error-label mb-0.5 not-italic font-medium text-caption leading-caption font-sans">Error</div>
                  {String(result)}
                </div>
              )}
              <Code title="Arguments" value={args} />
              {result !== undefined && !isError && <Code title="Result" value={result} />}
            </div>
          )}
        </div>
      </div>
      {steps.length > 0 && (
        // A plan's steps, under its row.
        <ol className="chat-plan mt-0.5 mr-0 mb-2 ml-[7.5px] py-0 pr-0 pl-9 border-l border-l-line text-ink [&_li]:py-0.5 [&_li]:px-0">
          {steps.map((step, i) => (
            <li key={i}>{step}</li>
          ))}
        </ol>
      )}
    </div>
  );
}
