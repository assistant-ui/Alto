import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { useNavigate } from "react-router";
import {
  ActionBarPrimitive,
  CompositeAttachmentAdapter,
  ErrorPrimitive,
  MessagePrimitive,
  SimpleImageAttachmentAdapter,
  SimpleTextAttachmentAdapter,
  ThreadPrimitive,
  WebSpeechDictationAdapter,
  groupPartByType,
  useAui,
  useAuiState,
  useLocalRuntime,
  useRemoteThreadListRuntime,
  type AssistantRuntime,
  type RemoteThreadListAdapter,
  type ChatModelAdapter,
  type ThreadAssistantMessagePart,
  type ThreadMessage,
  type ToolCallMessagePartProps,
} from "@assistant-ui/react";
import type { JSONValue, LanguageModelV4FilePart, LanguageModelV4Message, LanguageModelV4TextPart, LanguageModelV4ToolCallPart, LanguageModelV4ToolResultPart } from "@ai-sdk/provider";
import { AskAI } from "../components/AskAI";
import { IconButton } from "../components/Button";
import { IconSwap, type IconName } from "../components/Icon";
import { AllowAiCard, SettingsCard } from "../components/SettingsCard";
import { Trace, TraceStep } from "../components/Trace";
import type { SettingsPane } from "../lib/sandbox";
import { deleteChat, getChat, keepMessage, listChats, onChatDeleted, updateChat, type ChatMessage } from "../lib/chats";
import { someIdeas } from "../lib/dev-ideas";
import { chatModel, DEFAULT_CHAT_MODEL } from "../lib/dev-models";
import { loadRoles, onRolesChanged } from "../lib/roles-account";
import { useKept } from "../lib/use-kept";
import { NOT_RUN } from "../../../../packages/sdk/src/tool-loop.ts";
import { ShimmerText } from "alto-ui/kit/shimmer-text";
import { chatError } from "../components/looks";

/**
 * A tool call in words, as the design system's ToolCall says one: what it does while it is on its way, once it ran
 * and when it couldn't, then `what` it does it to (its name, in ToolCall's terms): "Wrote" "/index.html".
 */
export function toolWords(name: string, input: Record<string, unknown>): { doing: string; done: string; failed: string; what: string } {
  const text = (value: unknown) => (typeof value === "string" ? value : "");
  const path = text(input.path).replace(/^\/?(?=.)/, "/");
  const steps = Array.isArray(input.steps) ? input.steps.length : 0;
  const [doing, done, failed, what] =
    name === "create_dev_app" ? ["Creating app", "Created app", "Couldn't create app", text(input.name)]
    : name === "write_file" ? ["Writing", "Wrote", "Couldn't write", path]
    : name === "read_file" ? ["Reading", "Read", "Couldn't read", path]
    : name === "delete_file" ? ["Deleting", "Deleted", "Couldn't delete", path]
    : name === "list_files" ? ["Listing", "Listed", "Couldn't list", "files"]
    : name === "open_app" ? ["Opening", "Opened", "Couldn't open", "app"]
    : name === "get_app_logs" ? ["Reading", "Read", "Couldn't read", "logs"]
    : name === "skill" ? ["Reading skill", "Used skill", "Couldn't use skill", text(input.name)]
    : name === "plan" ? ["Planning", "Planned", "Couldn't plan", steps ? `${steps} ${steps === 1 ? "step" : "steps"}` : ""]
    : ["Listing", "Listed", "Couldn't list", "apps"];
  return { doing, done, failed, what };
}

type Part = ThreadAssistantMessagePart;

/** What a message's text parts say. */
const said = (message: ThreadMessage) => message.content.flatMap((p) => (p.type === "text" ? [p.text] : [])).join("\n");

/**
 * The thread as the model reads it (the AI SDK's messages): each question with what was attached to it, and each
 * answer as its steps, a step's tool calls followed by their results. A call a stop left without a result says so.
 */
function toWire(messages: readonly ThreadMessage[]): LanguageModelV4Message[] {
  const wire: LanguageModelV4Message[] = [];
  for (const m of messages) {
    if (m.role === "user") {
      const content = [...m.content, ...m.attachments.flatMap((a) => a.content ?? [])].flatMap((p): (LanguageModelV4TextPart | LanguageModelV4FilePart)[] => {
        if (p.type === "text") return p.text ? [{ type: "text", text: p.text }] : [];
        // A picture is a data: address; the model takes its bytes in base64.
        const data = p.type === "image" ? /^data:([^;,]+);base64,(.*)$/s.exec(p.image) : null;
        return data ? [{ type: "file", mediaType: data[1]!, data: { type: "data", data: data[2]! } }] : [];
      });
      if (content.length) wire.push({ role: "user", content });
    } else if (m.role === "assistant") {
      let step: (LanguageModelV4TextPart | LanguageModelV4ToolCallPart)[] = [];
      let results: LanguageModelV4ToolResultPart[] = [];
      const end = () => {
        if (step.length) wire.push({ role: "assistant", content: step });
        if (results.length) wire.push({ role: "tool", content: results });
        step = [];
        results = [];
      };
      for (const p of m.content) {
        if (p.type === "text") {
          if (results.length) end();
          if (p.text) step.push({ type: "text", text: p.text });
        } else if (p.type === "tool-call") {
          const { toolCallId, toolName, result } = p;
          step.push({ type: "tool-call", toolCallId, toolName, input: p.args });
          const output: LanguageModelV4ToolResultPart["output"] =
            result === undefined ? { type: "error-text", value: NOT_RUN }
            : p.isError ? { type: "error-text", value: String(result) }
            : typeof result === "string" ? { type: "text", value: result }
            : { type: "json", value: result as JSONValue };
          results.push({ type: "tool-result", toolCallId, toolName, output });
        }
      }
      end();
    }
  }
  return wire;
}

/** A dev app's page in Developer, as the assistant's tools open one. */
const DEV_APP = /^\/dev\/(dev-[^/]+)$/;

/** What may be attached: pictures the model can see, and text files, which it reads as text. */
const attachments = () =>
  new CompositeAttachmentAdapter([
    Object.assign(new SimpleImageAttachmentAdapter(), { accept: "image/png,image/jpeg,image/gif,image/webp" }),
    Object.assign(new SimpleTextAttachmentAdapter(), { accept: "text/*,application/json,application/javascript,application/xml,image/svg+xml,.md,.ts,.tsx,.jsx" }),
  ]);

/** A thread's id in the store: the one assistant-ui made for it on this page, without its prefix (threadSlug). */
const chatId = (threadId: string) => threadId.replace(/^__LOCALID_/, "");

/** What was said in the thread on screen, read from the store and kept there as it is said (assistant-ui's history adapter). */
function useChatHistory() {
  const aui = useAui();
  return useMemo(
    () => ({
      history: {
        async load() {
          const id = aui.threadListItem().getState().remoteId;
          return { messages: (id && (await getChat(id))?.messages) || [] };
        },
        async append(item: ChatMessage) {
          const { remoteId } = await aui.threadListItem().initialize();
          await keepMessage(remoteId, item);
        },
      },
    }),
    [aui],
  );
}

const listed = (c: { id: string; title?: string; custom?: Record<string, unknown>; at: number }) =>
  ({ status: "regular", remoteId: c.id, title: c.title, custom: c.custom, lastMessageAt: new Date(c.at) }) as const;

/**
 * The assistant's threads as assistant-ui keeps a list of them (its RemoteThreadListAdapter), in this device's store
 * (lib/chats.ts): a thread is kept from its first question, which is its title (the adapter's run names it), so there
 * is no title to generate.
 */
const CHATS: RemoteThreadListAdapter = {
  list: async () => ({ threads: (await listChats()).map(listed) }),
  initialize: async (threadId, o) => {
    const id = chatId(threadId);
    await updateChat(id, (c) => (o?.custom && !c.custom ? { ...c, custom: o.custom } : c), true);
    return { remoteId: id };
  },
  rename: (id, title) => updateChat(id, (c) => ({ ...c, title })),
  updateCustom: (id, custom) => updateChat(id, (c) => ({ ...c, custom })),
  archive: async () => {},
  delete: deleteChat,
  fetch: async (id) => {
    const chat = await getChat(chatId(id));
    if (!chat) throw new Error("That chat is gone.");
    return listed(chat);
  },
  generateTitle: async () => new ReadableStream({ start: (c) => c.close() }),
  unstable_useAdapters: useChatHistory,
};

/** The dev app the current thread has made or opened: kept on the thread (its `custom`). */
const threadApp = (runtime: AssistantRuntime) => {
  const app = runtime.threads.mainItem.getState().custom?.app;
  return typeof app === "string" ? app : undefined;
};

/**
 * The Developer page's conversations with its assistant (lib/dev-assistant.ts), as an assistant-ui runtime: a list
 * of threads, the current one shown whole by the Chat page (DevChat.tsx) and small by the face in the corner
 * (DevAsk). They are kept on this device (lib/chats.ts), so they outlast the page and are the same ones on Home and in
 * Developer; assistant-ui runs a thread inside the provider its runtime is given to, so that provider is around all of
 * Developer (Dev.tsx).
 *
 * A thread keeps the dev app it is about (`appId`, for the current one). On the Chat page (`inChat`) that app runs
 * beside the conversation, so one the assistant makes or opens there doesn't take the page; anywhere else the page
 * goes to it. `open` is the dev app on screen, so "this app" means it: the caller keeps it. `setApp` says which app
 * the thread on screen is about, before anything is asked.
 */
export function useDevAssistant(inChat: boolean) {
  const navigate = useNavigate();
  const open = useRef<{ id: string; name: string } | undefined>(undefined);
  const now = useRef({ inChat, navigate });
  now.current = { inChat, navigate };
  const self = useRef<AssistantRuntime | undefined>(undefined);
  const [kept, setModel] = useKept("alto:dev-chat-model", DEFAULT_CHAT_MODEL);
  // A kept GPT pick asks the default Claude model, and says so, while no app holds the AI gateway role (or signed out):
  // Alto would answer it with Claude anyway.
  const [gateway, setGateway] = useState(false);
  useEffect(() => {
    const load = () => void loadRoles().then((r) => setGateway(!!r?.holders["ai-gateway"]), () => setGateway(false));
    load();
    return onRolesChanged(load);
  }, []);
  const picked = chatModel(kept);
  const model = picked.gateway && !gateway ? DEFAULT_CHAT_MODEL : picked.id;
  const asks = useRef(model);
  asks.current = model;

  const adapter = useMemo<ChatModelAdapter>(
    () => ({
      async *run({ messages, abortSignal }) {
        const threads = self.current!.threads;
        const thread = threads.getItemById(threads.mainItem.getState().id);
        const last = messages[messages.length - 1];
        // A thread is listed under its first question.
        void thread
          .initialize()
          .then(() => (thread.getState().title ? undefined : thread.rename((last && said(last).replace(/\s+/g, " ").trim().slice(0, 80)) || "Attachment")))
          .catch(() => {});
        // The thread is about the dev app it last worked on: the one on screen when it is asked, then any it makes or opens.
        const about = (app: string) => void (thread.getState().custom?.app === app ? undefined : thread.updateCustom({ app }).catch(() => {}));
        if (open.current) about(open.current.id);

        const parts: Part[] = [];
        let ended: { error?: unknown } | undefined;
        let changed = false;
        let wake = () => {};
        const note = () => {
          changed = true;
          wake();
        };
        const { askDevAssistant } = await import("../lib/dev-assistant");
        void askDevAssistant(toWire(messages), {
          open: open.current,
          navigate: (to) => {
            const app = DEV_APP.exec(to)?.[1];
            if (app) about(app);
            // Only the thread on screen moves the page: one left answering after New thread just keeps its app.
            if (threads.mainItem.getState().id !== thread.getState().id) return;
            if (!app || !now.current.inChat) now.current.navigate(to);
          },
          signal: abortSignal,
          model: asks.current,
          // The answer grows in its last part; text after a tool call starts a new one.
          text: (delta) => {
            const end = parts[parts.length - 1];
            if (end?.type === "text") parts[parts.length - 1] = { type: "text", text: end.text + delta };
            else parts.push({ type: "text", text: delta });
            note();
          },
          calling: ({ id, name }) => {
            if (parts.some((p) => p.type === "tool-call" && p.toolCallId === id)) return;
            parts.push({ type: "tool-call", toolCallId: id, toolName: name, args: {}, argsText: "" });
            note();
          },
          // Tools run one at a time, in the order they were called. A call that gave nothing back still has a result.
          tool: ({ name, input, output, error }) => {
            const i = parts.findIndex((p) => p.type === "tool-call" && p.toolName === name && p.result === undefined);
            const call = parts[i];
            if (call?.type !== "tool-call") return;
            parts[i] = { ...call, args: input as typeof call.args, argsText: JSON.stringify(input), result: error ?? (output || "ok"), isError: error !== undefined };
            note();
          },
        })
          .then(() => (ended = {}), (error: unknown) => (ended = { error }))
          .finally(note);

        while (!ended) {
          if (!changed) await new Promise<void>((resolve) => (wake = resolve));
          changed = false;
          if (!ended) yield { content: [...parts] };
        }
        const { error } = ended as { error?: unknown };
        if (error === undefined || abortSignal.aborted) return yield { content: [...parts] };
        const code = String((error as { code?: unknown }).code);
        // Not allowed: an answered Don't allow is kept, and Settings' App permissions turns it on; a question closed
        // keeps nothing (App permissions doesn't list the assistant), so the chat asks it again in place; the account
        // out of reach, its answer can't be read: plain words, and nothing to press.
        if (code === "denied") {
          const { aiBlocked, ACCOUNT_UNREADABLE } = await import("../lib/dev-assistant");
          const blocked = await aiBlocked();
          if (blocked === "unreadable") return yield { content: [...parts], status: { type: "incomplete", reason: "error", error: ACCOUNT_UNREADABLE } };
          if (!blocked) {
            const stop: Stopped = { message: "The assistant can't use AI until you allow it.", allow: true };
            return yield { content: [...parts], status: { type: "incomplete", reason: "error", error: stop } };
          }
        }
        // The shell's refusal is worded for an app: the assistant's own says where its switch is.
        const why = code === "denied" ? "The assistant can't use AI: you answered Don't allow. Turn it on in Settings, under App permissions." : error instanceof Error ? error.message : String(error);
        // Where Settings mends it, the error says which pane: the chat offers the way there.
        const pane = SETTINGS_FOR[code];
        yield { content: [...parts], status: { type: "incomplete", reason: "error", error: pane ? ({ message: why, pane } satisfies Stopped) : why } };
      },
    }),
    [],
  );
  // Dictation is the browser's own speech recognition, where it has one.
  const adapters = useMemo(() => ({ attachments: attachments(), ...(WebSpeechDictationAdapter.isSupported() && { dictation: new WebSpeechDictationAdapter() }) }), []);
  // Each thread is a local runtime; the list of them, and what was said in each, is kept on this device (CHATS).
  const options = useMemo(() => ({ runtimeHook: () => useLocalRuntime(adapter, { adapters }), adapter: CHATS }), [adapter, adapters]);
  const runtime = useRemoteThreadListRuntime(options);
  self.current = runtime;
  // One deleted elsewhere (the sidebar's Recents, another window) goes from here too, and a new thread is in its place.
  useEffect(
    () =>
      onChatDeleted((id) => {
        const { mainThreadId, threadIds } = runtime.threads.getState();
        const thread = [mainThreadId, ...threadIds].find((t) => threadSlug(t) === id);
        if (thread) void runtime.threads.getItemById(thread).delete().catch(() => {});
      }),
    [runtime],
  );

  /** A new thread, for the corner's panel: the conversation is empty again. The one left stays in the list, and goes on if it was answering. */
  const startNew = useCallback(() => void runtime.threads.switchToNewThread(), [runtime]);
  const appId = useSyncExternalStore(
    useCallback((changed: () => void) => runtime.threads.mainItem.subscribe(changed), [runtime]),
    () => threadApp(runtime),
  );

  const setApp = useCallback((app: string | undefined) => void runtime.threads.mainItem.updateCustom(app ? { app } : undefined).catch(() => {}), [runtime]);

  return { runtime, startNew, appId, setApp, open, model, setModel, gateway };
}

/** A thread in an address (/chat/<this>): its id, without the prefix assistant-ui gives one made on this page. */
export const threadSlug = (id: string) => id.replace(/^__LOCALID_/, "");

/**
 * The Chat page's address and the thread on screen, kept as one: /chat is a thread nothing was asked in yet, and
 * /chat/<thread> one that was. The address picks the thread; a thread's first question gives the address its id,
 * and an address whose thread is gone (deleted, or from before a reload) goes back to /chat.
 */
export function useChatAddress(runtime: AssistantRuntime, inChat: boolean, slug: string | undefined) {
  const navigate = useNavigate();
  const threads = useSyncExternalStore(
    useCallback((changed: () => void) => runtime.threads.subscribe(changed), [runtime]),
    () => {
      const { mainThreadId, threadIds, isLoading } = runtime.threads.getState();
      return `${isLoading ? "loading" : ""} ${mainThreadId} ${threadIds.join(" ")}`;
    },
  );
  // The kept threads are read as the page starts: until they are in, none is gone.
  const loaded = !threads.startsWith("loading");
  useEffect(() => {
    if (!inChat || !loaded) return;
    const { mainThreadId, threadIds } = runtime.threads.getState();
    const id = threadIds.find((t) => threadSlug(t) === slug);
    if (slug === undefined) {
      if (threadIds.includes(mainThreadId)) void runtime.threads.switchToNewThread();
    } else if (!id) navigate("/chat", { replace: true });
    else if (id !== mainThreadId) void runtime.threads.switchToThread(id);
    // Only a change of address picks a thread.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [inChat, slug, loaded]);
  useEffect(() => {
    if (!inChat || !loaded) return;
    const { mainThreadId, threadIds } = runtime.threads.getState();
    if (slug === undefined) {
      if (threadIds.includes(mainThreadId)) navigate(`/chat/${threadSlug(mainThreadId)}`, { replace: true });
    } else if (!threadIds.some((t) => threadSlug(t) === slug)) navigate("/chat", { replace: true });
    // Only a change of the threads moves the address.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [threads]);
}

/** The Settings pane that mends an AI error, by its code: no key (or a refused one), or the assistant refused AI. */
const SETTINGS_FOR: Record<string, SettingsPane | undefined> = { "not-configured": "ai", denied: "permissions" };

/**
 * Why an answer stopped, as a turn's status keeps it: the words, and the Settings pane that mends it when one does, or
 * `allow`: the person closed the AI question, which the chat asks again (AllowAiCard).
 */
export type Stopped = { message: string; pane?: SettingsPane; allow?: true };
export function stopped(error: unknown): Stopped {
  return typeof error === "object" && error !== null && "message" in error ? (error as Stopped) : { message: String(error) };
}

/** Why the turn failed; where Settings mends it, Settings as an item in its place, and the AI question again where it was only closed. */
export function Why() {
  const error = useAuiState(({ message }) => (message.status?.type === "incomplete" && message.status.reason === "error" ? message.status.error : undefined));
  const { message, pane, allow } = stopped(error);
  return pane ? <SettingsCard pane={pane} /> : allow ? <AllowAiCard /> : <ErrorPrimitive.Root className={chatError}>{message}</ErrorPrimitive.Root>;
}

/** A tool's glyph in the trace. */
const TOOL_ICON: Record<string, IconName | undefined> = {
  create_dev_app: "package",
  write_file: "pencil-edit-02",
  read_file: "file-01",
  delete_file: "delete-02",
  list_files: "folder-01",
  open_app: "grid-view",
  get_app_logs: "source-code",
  skill: "book-open-01",
  plan: "left-to-right-list-bullet",
};

/** What a tool was given or gave back: a string as it is, anything else as indented JSON. */
const shown = (value: unknown) => (typeof value === "string" ? value : JSON.stringify(value, null, 2));

/**
 * A tool call as a step of the trace: what it does and to what, opening to what it was sent and what came back. One
 * that failed starts open, on why. A stopped answer leaves the call quiet.
 */
function Step({ toolName, args, result, isError, status }: Pick<ToolCallMessagePartProps, "toolName" | "args" | "result" | "isError" | "status">) {
  const words = toolWords(toolName, args);
  const state = result !== undefined ? (isError ? "failed" : undefined) : status.type === "running" ? "running" : "waiting";
  const [chosen, setChosen] = useState<boolean>();
  const open = chosen ?? state === "failed";
  // What it holds can be a whole file: drawn once it is first opened, and kept while it closes.
  const [drawn, setDrawn] = useState(open);
  if (open && !drawn) setDrawn(true);
  return (
    <TraceStep icon={TOOL_ICON[toolName] ?? "wrench-01"} title={`${state === "failed" ? words.failed : state ? words.doing : words.done} ${words.what}`} status={state} open={open} onOpenChange={setChosen}>
      <>
        {drawn && <pre tabIndex={0}>{shown(args)}</pre>}
        {drawn && result !== undefined && (isError ? <p className={chatError}>{String(result)}</p> : <pre tabIndex={0}>{shown(result)}</pre>)}
      </>
    </TraceStep>
  );
}

/**
 * The tool calls an answer made in a row, as assistant-ui's chain of thought: one line that opens into the kit's Trace
 * of them, open while they run and shut once the answer has gone on. A lone call is its own line.
 */
function Steps({ indices, children }: { indices: readonly number[]; children: ReactNode }) {
  // Still at the answer's end, and the answer still coming: more steps may follow.
  const running = useAuiState(({ message }) => message.status?.type === "running" && indices[indices.length - 1] === message.content.length - 1);
  const [chosen, setChosen] = useState<boolean>();
  if (indices.length === 1) return <Trace>{children}</Trace>;
  return (
    <Trace>
      <TraceStep icon="ai-magic" title={running ? "Working" : `Took ${indices.length} steps`} status={running ? "running" : undefined} open={chosen ?? running} onOpenChange={setChosen}>
        <Trace>{children}</Trace>
      </TraceStep>
    </Trace>
  );
}

/** An answer's parts: its tool calls, each row of them one group. */
const STEPS = groupPartByType({ "tool-call": ["group-steps"] });

/** Where a pointer hovers, a reply's actions wait for it; on a touch screen the newest reply keeps its own. */
const HOVERS = matchMedia("(hover: hover)").matches;

/**
 * A message of the panel's conversation, after assistant-ui's message pair: what the person asked in a bubble at the
 * right (with the names of what they attached), and the answer under it on the page, its steps as a trace, why it
 * stopped if it failed, and Copy and Regenerate once it is hovered.
 */
function Turn() {
  const asked = useAuiState(({ message }) => (message.role === "assistant" ? undefined : [said(message as ThreadMessage), ...(message.attachments ?? []).map((a) => a.name)].filter(Boolean).join("\n")));
  // Nothing on screen is moving: no text is coming in and no tool call is on its way.
  const thinking = useAuiState(({ message }) => {
    const last = message.content[message.content.length - 1];
    return message.status?.type === "running" && (!last || (last.type === "tool-call" && last.result !== undefined));
  });
  const copied = useAuiState((s) => s.message.isCopied);
  if (asked !== undefined) return <MessagePrimitive.Root className="ask-ai-user [.chat-float_&]:border-transparent [.chat-float_&]:bg-[color-mix(in_srgb,var(--fg)_6%,transparent)] self-end max-w-[85%] py-2 px-3 rounded-lg bg-selected whitespace-pre-wrap wrap-anywhere">{asked}</MessagePrimitive.Root>;
  return (
    <MessagePrimitive.Root className="ask-ai-reply flex flex-col gap-2.5 min-w-0 wrap-anywhere [&_p]:m-0 [&_p]:whitespace-pre-wrap">
      <MessagePrimitive.GroupedParts groupBy={STEPS} indicator="never">
        {({ part, children }) =>
          part.type === "group-steps" ? <Steps indices={part.indices}>{children}</Steps>
          : part.type === "text" ? <p>{part.text}</p>
          : part.type === "tool-call" ? <Step {...part} />
          : null
        }
      </MessagePrimitive.GroupedParts>
      {thinking && (
        <p role="status">
          <ShimmerText>Thinking</ShimmerText>
        </p>
      )}
      <MessagePrimitive.Error>
        <Why />
      </MessagePrimitive.Error>
      <div className="ask-ai-actions h-6 -mt-1 mr-0 mb-0 -ml-[5px] [&>div]:flex [&>div]:gap-1">
        <ActionBarPrimitive.Root hideWhenRunning autohide={HOVERS ? "always" : "not-last"}>
          <ActionBarPrimitive.Copy asChild>
            <IconButton label="Copy" tip="Copy" size="sm">
              <IconSwap name={copied ? "tick-02" : "copy-01"} size={14} />
            </IconButton>
          </ActionBarPrimitive.Copy>
          <ActionBarPrimitive.Reload asChild>
            <IconButton icon="refresh" label="Regenerate" tip="Regenerate" size="sm" />
          </ActionBarPrimitive.Reload>
        </ActionBarPrimitive.Root>
      </div>
    </MessagePrimitive.Root>
  );
}

/**
 * The Developer page's assistant as Alto's face in its bottom right corner: the current thread (useDevAssistant), small,
 * beside an app. In the shell's sidebar it is Alto (components/AltoChat.tsx), by that name, `docked` there.
 */
export function DevAsk({ app, onNew, title = "Assistant", docked }: { app?: { id: string; name: string }; onNew: () => void; title?: string; docked?: Parameters<typeof AskAI>[0]["docked"] }) {
  const aui = useAui();
  // Read whole, so the panel is drawn again as an answer comes in and keeps its newest line in view.
  const asked = useAuiState((s) => s.thread.messages).length > 0;
  const busy = useAuiState((s) => s.thread.isRunning);
  // A thread is named by its first question: until then it has no name.
  const name = useAuiState((s) => s.threadListItem.title) || "Untitled";
  // A few apps to ask for (lib/dev-ideas.ts), by their short names: one sends what it stands for.
  const [ideas] = useState(() => someIdeas(3));

  return (
    <AskAI
      title={title}
      name={name}
      docked={docked}
      greeting={app ? `What should ${app.name} do next?` : "Ask Alto"}
      suggestions={app ? ["Explain how this app works", "Add a dark mode", "Fix the errors in the logs"] : ideas.map((i) => i.label)}
      placeholder={app ? "Ask for a change" : "Describe an app"}
      thread={asked && <ThreadPrimitive.Messages>{() => <Turn />}</ThreadPrimitive.Messages>}
      busy={busy}
      onSubmit={(text) => aui.thread().append(ideas.find((i) => i.label === text)?.ask ?? text)}
      onStop={() => aui.thread().cancelRun()}
      onNew={onNew}
      chats={async () => (await listChats()).flatMap((c) => (c.title ? [{ id: c.id, title: c.title }] : []))}
      onChat={(id) => void aui.threads().switchToThread(id)}
    />
  );
}
