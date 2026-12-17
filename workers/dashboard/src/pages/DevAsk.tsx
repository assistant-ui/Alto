import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useNavigate } from "react-router";
import {
  CompositeAttachmentAdapter,
  SimpleImageAttachmentAdapter,
  SimpleTextAttachmentAdapter,
  WebSpeechDictationAdapter,
  useAui,
  useAuiState,
  useLocalRuntime,
  type AssistantRuntime,
  type ChatModelAdapter,
  type ThreadAssistantMessagePart,
  type ThreadMessage,
} from "@assistant-ui/react";
import { AskAI, type AskItem } from "../components/AskAI";
import type { WireMessage } from "../lib/dev-assistant";
import { someIdeas } from "../lib/dev-ideas";
import { chatModel, DEFAULT_CHAT_MODEL } from "../lib/dev-models";
import { loadRoles, onRolesChanged } from "../lib/roles-account";
import { useKept } from "../lib/use-kept";
import { NOT_RUN } from "../../../../packages/appos/src/tool-loop.ts";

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
function toWire(messages: readonly ThreadMessage[]): WireMessage[] {
  const wire: WireMessage[] = [];
  for (const m of messages) {
    if (m.role === "user") {
      const content = [...m.content, ...m.attachments.flatMap((a) => a.content ?? [])].flatMap((p): unknown[] => {
        if (p.type === "text") return p.text ? [{ type: "text", text: p.text }] : [];
        // A picture is a data: address; the model takes its bytes in base64.
        const data = p.type === "image" ? /^data:([^;,]+);base64,(.*)$/s.exec(p.image) : null;
        return data ? [{ type: "file", mediaType: data[1], data: data[2] }] : [];
      });
      if (content.length) wire.push({ role: "user", content });
    } else if (m.role === "assistant") {
      let step: unknown[] = [];
      let results: unknown[] = [];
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
          const output =
            result === undefined ? { type: "error-text", value: NOT_RUN }
            : p.isError ? { type: "error-text", value: String(result) }
            : typeof result === "string" ? { type: "text", value: result }
            : { type: "json", value: result };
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

/** The dev app the current thread has made or opened: kept on the thread (its `custom`). */
const threadApp = (runtime: AssistantRuntime) => {
  const app = runtime.threads.mainItem.getState().custom?.app;
  return typeof app === "string" ? app : undefined;
};

/**
 * The Developer page's conversations with its assistant (lib/dev-assistant.ts), as an assistant-ui runtime: a list
 * of threads, the current one shown whole by the Chat page (DevChat.tsx) and small by the critter in the corner
 * (DevAsk). They last as long as the page: assistant-ui keeps a thread inside the provider its runtime is given to,
 * so that provider is around all of Developer (Dev.tsx).
 *
 * A thread keeps the dev app it is about (`appId`, for the current one). On the Chat page (`inChat`) that app runs
 * beside the conversation, so one the assistant makes or opens there doesn't take the page; anywhere else the page
 * goes to it. `open` is the dev app on screen, so "this app" means it: the caller keeps it. `setApp` says which app
 * the thread on screen is about, before anything is asked. `tools` is which of the assistant's tools are on (Create,
 * Edit, Plan), kept on this device.
 */
export function useDevAssistant(inChat: boolean) {
  const navigate = useNavigate();
  const open = useRef<{ id: string; name: string } | undefined>(undefined);
  const now = useRef({ inChat, navigate });
  now.current = { inChat, navigate };
  const self = useRef<AssistantRuntime | undefined>(undefined);
  const [kept, setModel] = useKept("appos:dev-chat-model", DEFAULT_CHAT_MODEL);
  // A kept GPT pick asks the default Claude model, and says so, while no app holds the AI gateway role (or signed out):
  // appOS would answer it with Claude anyway.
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
        // The shell's refusal is worded for an app: the assistant's own says where its switch is.
        const why =
          (error as { code?: unknown }).code === "denied"
            ? "The assistant can't use AI until you allow it. If you closed the question, reload the page to see it again. If you answered Don't allow, turn it on in Settings, under App permissions."
            : error instanceof Error ? error.message : String(error);
        yield { content: [...parts], status: { type: "incomplete", reason: "error", error: why } };
      },
    }),
    [],
  );
  // Dictation is the browser's own speech recognition, where it has one.
  const adapters = useMemo(() => ({ attachments: attachments(), ...(WebSpeechDictationAdapter.isSupported() && { dictation: new WebSpeechDictationAdapter() }) }), []);
  const runtime = useLocalRuntime(adapter, { adapters });
  self.current = runtime;

  /** A new thread, for the corner's panel: the conversation is empty again. The one left stays in the list, and goes on if it was answering. */
  const startNew = useCallback(() => void runtime.threads.switchToNewThread(), [runtime]);
  const appId = useSyncExternalStore(
    useCallback((changed: () => void) => runtime.threads.mainItem.subscribe(changed), [runtime]),
    () => threadApp(runtime),
  );

  const setApp = useCallback((app: string | undefined) => void runtime.threads.mainItem.updateCustom(app ? { app } : undefined).catch(() => {}), [runtime]);

  return { runtime, startNew, appId, setApp, open, model, setModel, gateway };
}

/** A thread in an address (/dev/chat/<this>): its id, without the prefix assistant-ui gives one made on this page. */
export const threadSlug = (id: string) => id.replace(/^__LOCALID_/, "");

/**
 * The Chat page's address and the thread on screen, kept as one: /dev/chat is a thread nothing was asked in yet, and
 * /dev/chat/<thread> one that was. The address picks the thread; a thread's first question gives the address its id,
 * and an address whose thread is gone (deleted, or from before a reload) goes back to /dev/chat.
 */
export function useChatAddress(runtime: AssistantRuntime, inChat: boolean, slug: string | undefined) {
  const navigate = useNavigate();
  const threads = useSyncExternalStore(
    useCallback((changed: () => void) => runtime.threads.subscribe(changed), [runtime]),
    () => {
      const { mainThreadId, threadIds } = runtime.threads.getState();
      return `${mainThreadId} ${threadIds.join(" ")}`;
    },
  );
  useEffect(() => {
    if (!inChat) return;
    const { mainThreadId, threadIds } = runtime.threads.getState();
    const id = threadIds.find((t) => threadSlug(t) === slug);
    if (slug === undefined) {
      if (threadIds.includes(mainThreadId)) void runtime.threads.switchToNewThread();
    } else if (!id) navigate("/dev/chat", { replace: true });
    else if (id !== mainThreadId) void runtime.threads.switchToThread(id);
    // Only a change of address picks a thread.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [inChat, slug]);
  useEffect(() => {
    if (!inChat) return;
    const { mainThreadId, threadIds } = runtime.threads.getState();
    if (slug === undefined) {
      if (threadIds.includes(mainThreadId)) navigate(`/dev/chat/${threadSlug(mainThreadId)}`, { replace: true });
    } else if (!threadIds.some((t) => threadSlug(t) === slug)) navigate("/dev/chat", { replace: true });
    // Only a change of the threads moves the address.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [threads]);
}

/** A message as the lines the critter's panel draws: what was said, each tool call once it ran, and why an answer stopped. */
function lines(message: ThreadMessage): AskItem[] {
  if (message.role !== "assistant") return [{ kind: "user", text: said(message) }];
  const items = message.content.flatMap((p): AskItem[] => {
    if (p.type === "text") return [{ kind: "assistant", text: p.text }];
    if (p.type !== "tool-call" || p.result === undefined) return [];
    const words = toolWords(p.toolName, p.args);
    return [p.isError ? { kind: "error", text: `${words.failed} ${words.what}: ${String(p.result)}` } : { kind: "did", text: `${words.done} ${words.what}` }];
  });
  const { status } = message;
  if (status.type === "incomplete" && status.reason === "error") items.push({ kind: "error", text: String(status.error) });
  return items;
}

/** The Developer page's assistant as a critter in its bottom right corner: the current thread (useDevAssistant), small, beside an app. */
export function DevAsk({ app, onNew }: { app?: { id: string; name: string }; onNew: () => void }) {
  const aui = useAui();
  const messages = useAuiState((s) => s.thread.messages);
  const busy = useAuiState((s) => s.thread.isRunning);
  const items = useMemo(() => messages.flatMap(lines), [messages]);
  // A few apps to ask for (lib/dev-ideas.ts), by their short names: one sends what it stands for.
  const [ideas] = useState(() => someIdeas(3));

  return (
    <AskAI
      title="Assistant"
      greeting={app ? `What should ${app.name} do next?` : "What do you want to make?"}
      suggestions={app ? ["Explain how this app works", "Add a dark mode", "Fix the errors in the logs"] : ideas.map((i) => i.label)}
      placeholder={app ? "Ask for a change" : "Describe an app"}
      items={items}
      busy={busy}
      onSubmit={(text) => aui.thread().append(ideas.find((i) => i.label === text)?.ask ?? text)}
      onStop={() => aui.thread().cancelRun()}
      onNew={onNew}
    />
  );
}
