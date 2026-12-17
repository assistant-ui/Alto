import { useEffect, useRef, useState } from "react";
import {
  AttachmentPrimitive,
  AuiIf,
  ComposerPrimitive,
  ErrorPrimitive,
  MessagePrimitive,
  ThreadPrimitive,
  useAui,
  useAuiState,
  type TextMessagePartProps,
  type ToolCallMessagePartProps,
} from "@assistant-ui/react";
import { AppIcon } from "../components/AppIcon";
import { IconButton } from "../components/Button";
import { Critter } from "../components/Critter";
import { Icon } from "../components/Icon";
import { Menu, MenuItem, MenuLabel, MenuSeparator } from "../components/Menu";
import { NARROW, usePanels } from "../components/Panels";
import type { AppSummary } from "../lib/apps";
import { chatModel, CLAUDE_MODELS, GPT_MODELS, type ChatModel } from "../lib/dev-models";
import { someIdeas } from "../lib/dev-ideas";
import type { DevAppSummary } from "../lib/dev-store";
import { hostLabel, loadFileTree, type HomeFile } from "../lib/files";
import type { StoreItem } from "../lib/use-open-app";
import { toolWords } from "./DevAsk";

/**
 * /dev/chat: a conversation with Developer's assistant (DevAsk.tsx's useDevAssistant) as a page, drawn with
 * assistant-ui in the design system's parts: Composer (its card on a new thread, its one line under a conversation),
 * Attachment's chip, Message, ToolCall and ThinkingIndicator. A new thread offers requests to try, as pills, and its
 * composer names the model the assistant asks, over a menu of them. The composer's plus opens
 * Apps, Files and the Store as lists: the apps as Home has them (a draft is the app the thread is about), the files
 * as the Files app has them, over the device's own picker, and the store's apps as Home's Store tab has them. The sidebar's Chat starts a new thread here and its Chats lists the others. The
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
   * The store's apps as Home's Store tab lists them, from the catalog Developer already has (undefined while it loads, an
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
  const running = useAuiState((s) => s.thread.isRunning);
  const listening = useAuiState((s) => s.composer.dictation != null);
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
    <ThreadPrimitive.Root className="chat" data-empty={empty ? "" : undefined}>
      <ThreadPrimitive.Viewport className="chat-view">
        {empty && (
          <>
            <div className="chat-hello">
              <Critter shape="orb" size={56} />
              <h2>What do you want to make?</h2>
            </div>
            <div className="chat-suggestions">
              {ideas.map((idea, i) => (
                <button key={idea.label} type="button" className="chat-suggest" style={{ animationDelay: `${120 + i * 70}ms` }} onClick={() => aui.thread().append(idea.ask)}>
                  {idea.label}
                </button>
              ))}
            </div>
          </>
        )}
        <ThreadPrimitive.Messages>{({ message }) => (message.role === "user" ? <Asked /> : <Answer />)}</ThreadPrimitive.Messages>
        <ThreadPrimitive.ViewportFooter className="chat-foot">
          <div className="chat-composer-wrap">
          {status && <p className="chat-status" role="status">{status}</p>}
          <ComposerPrimitive.Root className="chat-composer">
            <div className="chat-attachments">
              <ComposerPrimitive.Attachments>{() => <Attached remove />}</ComposerPrimitive.Attachments>
            </div>
            <ComposerPrimitive.Input className="chat-input" rows={1} maxRows={10} autoFocus placeholder={empty ? "Describe an app" : "Ask for a change"} aria-label="Message" />
            <div className="chat-composer-bar">
              <IconButton icon="add-01" label="Add" tip="Add" className="chat-add" aria-haspopup="menu" aria-expanded={menu?.kind === "add"} onClick={(e) => toggleMenu("add", e.currentTarget)} />
              {/* The device's file picker, which Files' first row opens. */}
              <ComposerPrimitive.AddAttachment ref={upload} hidden tabIndex={-1} aria-hidden />
              <span className="chat-composer-space" />
              <button type="button" className="chat-ghost chat-model" aria-label={`Model: ${chatModel(model).name}`} aria-haspopup="menu" aria-expanded={menu?.kind === "model"} onClick={(e) => toggleMenu("model", e.currentTarget)}>
                <span>{chatModel(model).name}</span>
                <Icon name="arrow-down-01" />
              </button>
              <AuiIf condition={(s) => s.thread.capabilities.dictation}>
                {listening ? (
                  <ComposerPrimitive.StopDictation asChild>
                    <IconButton label="Stop dictating" tip="Stop dictating" className="chat-stop chat-mic">
                      <span className="chat-stop-glyph" />
                    </IconButton>
                  </ComposerPrimitive.StopDictation>
                ) : (
                  <ComposerPrimitive.Dictate asChild>
                    <IconButton icon="mic-01" label="Dictate" tip="Dictate" className="chat-mic" />
                  </ComposerPrimitive.Dictate>
                )}
              </AuiIf>
              {running ? (
                <ComposerPrimitive.Cancel asChild>
                  <IconButton label="Stop" className="chat-stop chat-primary">
                    <span className="chat-stop-glyph" />
                  </IconButton>
                </ComposerPrimitive.Cancel>
              ) : (
                <ComposerPrimitive.Send asChild>
                  <IconButton icon="arrow-up-02" label="Send" className="chat-send chat-primary" />
                </ComposerPrimitive.Send>
              )}
            </div>
          </ComposerPrimitive.Root>
          </div>
        </ThreadPrimitive.ViewportFooter>
      </ThreadPrimitive.Viewport>
      {menu?.kind === "model" && <ModelMenu anchor={menu.anchor} onClose={() => setMenu(null)} model={model} onModel={onModel} gateway={gateway} />}
      {menu?.kind === "add" && (
        <Menu label="Add" anchor={menu.anchor} onClose={() => setMenu(null)}>
          <MenuItem icon="grid-view" keepOpen onClick={() => show("apps")}>Apps</MenuItem>
          <MenuItem icon="folder-01" keepOpen onClick={() => show("files")}>Files</MenuItem>
          {store && <MenuItem icon="store-01" keepOpen onClick={() => show("store")}>Store</MenuItem>}
        </Menu>
      )}
      {menu?.kind === "apps" && (
        <Menu label="Apps" anchor={menu.anchor} className="chat-pick" onClose={() => setMenu(null)}>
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
    <AttachmentPrimitive.Root className="chat-attachment">
      <span className="chat-attachment-thumb">{src ? <img src={src} alt="" /> : <Icon name="file-01" size={14} />}</span>
      <span className="chat-attachment-name">{name}</span>
      {remove && (
        <AttachmentPrimitive.Remove asChild>
          <button type="button" className="chat-attachment-remove" aria-label={`Remove ${name}`}>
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
    <MessagePrimitive.Root className="chat-msg chat-msg-user">
      <div className="chat-attachments">
        <MessagePrimitive.Attachments>{() => <Attached />}</MessagePrimitive.Attachments>
      </div>
      {text && (
        <div className="chat-msg-body">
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
    <MessagePrimitive.Root className="chat-msg chat-msg-assistant">
      <div className="chat-msg-body">
        <MessagePrimitive.Parts components={{ Text: Said, tools: { Fallback: ToolRow } }} />
        {thinking && (
          <div className="chat-thinking" role="status">
            <span className="chat-shimmer">Thinking</span>
          </div>
        )}
        <MessagePrimitive.Error>
          <ErrorPrimitive.Root className="chat-error">
            <ErrorPrimitive.Message />
          </ErrorPrimitive.Root>
        </MessagePrimitive.Error>
      </div>
    </MessagePrimitive.Root>
  );
}

const Plain = ({ text }: TextMessagePartProps) => <>{text}</>;
const Said = ({ text }: TextMessagePartProps) => <p>{text}</p>;

type MenuKind = "add" | "apps" | "files" | "store" | "model";

/** What is read when a list opens: undefined until it is in, an Error when it couldn't be. */
function useRead<T>(read: () => Promise<T>): T | Error | undefined {
  const [value, setValue] = useState<T | Error>();
  useEffect(() => {
    let stale = false;
    void read().then((v) => !stale && setValue(v), (e: unknown) => !stale && setValue(e instanceof Error ? e : new Error(String(e))));
    return () => {
      stale = true;
    };
  }, []);
  return value;
}

/**
 * The models the assistant can ask: Claude's, which appOS calls itself, and ChatGPT's, which only the AI Gateway app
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
  const tree = useRead(loadFileTree);
  const files = tree && !(tree instanceof Error) ? [...tree.files].sort((a, b) => (b.at ?? 0) - (a.at ?? 0)).slice(0, ROWS) : [];
  return (
    <Menu key={tree ? "in" : "wait"} label="Files" anchor={anchor} className="chat-pick" onClose={onClose}>
      <MenuItem icon="upload-01" onClick={onUpload}>Upload from this device</MenuItem>
      {!tree && <MenuItem disabled>Loading your files…</MenuItem>}
      {tree instanceof Error && <MenuItem disabled>Couldn&apos;t list your files</MenuItem>}
      {files.length > 0 && <MenuLabel>Your files</MenuLabel>}
      {files.map((f) => (
        <MenuItem key={f.key} media={<AppIcon name={f.app.name} icon={f.app.icon} appKey={f.app.key} />} description={`${f.app.name} · ${hostLabel(f.host)}`} onClick={() => onFile(f)}>
          {f.title}
        </MenuItem>
      ))}
    </Menu>
  );
}

/** The store's apps as Home's Store tab has them (useOpenApp's storeList): one opens its copy here, and is added first when there is none. */
function StoreMenu({ anchor, onClose, store, opening }: { anchor: HTMLElement; onClose: () => void; store: { items: StoreItem[] | Error | undefined; retry: () => void }; opening: string[] }) {
  const { items, retry } = store;
  return (
    <Menu key={items ? "in" : "wait"} label="Store" anchor={anchor} className="chat-pick" onClose={onClose}>
      {!items && <MenuItem disabled>Loading the store…</MenuItem>}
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
    <div className="chat-code">
      <div className="chat-code-title">{title}</div>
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
    <div className="chat-tool" data-state={state}>
      <button type="button" className="chat-tool-trigger" aria-expanded={open} onClick={() => setChosen(!open)}>
        <span className="chat-tool-state">{state === "running" ? <span className="chat-spinner" role="img" aria-label="Running" /> : <Icon name={state === "done" ? "tick-02" : state === "failed" ? "alert-02" : "cancel-01"} />}</span>
        <span className="chat-tool-label">
          {state === "running" ? <span className="chat-shimmer">{words.doing}</span> : state === "failed" ? words.failed : state === "done" ? words.done : words.doing} <span className="chat-tool-name">{words.what}</span>
        </span>
        <span className="chat-tool-chevron">
          <Icon name="arrow-right-01" size={14} />
        </span>
      </button>
      <div className="chat-tool-panel" inert={!open}>
        <div>
          {drawn && (
            <div className="chat-tool-detail">
              {isError && (
                <div className="chat-tool-error">
                  <div className="chat-tool-error-label">Error</div>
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
        <ol className="chat-plan">
          {steps.map((step, i) => (
            <li key={i}>{step}</li>
          ))}
        </ol>
      )}
    </div>
  );
}
