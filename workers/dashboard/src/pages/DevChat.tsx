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
import { IconButton } from "../components/Button";
import { Critter } from "../components/Critter";
import { Icon } from "../components/Icon";
import { NARROW, usePanels } from "../components/Panels";
import { toolWords } from "./DevAsk";

const SUGGESTIONS = ["Make a to-do list", "Make a pomodoro timer", "Make a tip calculator"];

/**
 * /dev/chat: a conversation with Developer's assistant (DevAsk.tsx's useDevAssistant) as a page, drawn with
 * assistant-ui in the design system's parts: Composer (its card on a new thread, its one line under a conversation),
 * Attachment's chip, Message, ToolCall's row and ThinkingIndicator. A new thread offers requests to try, as pills.
 * The sidebar's Chat starts a new thread here and its Chats lists the others. The app the assistant makes or opens
 * (`appId`) runs in the right panel, which opens for it; the conversation stays here.
 */
export function DevChat({ appId }: { appId: string | undefined }) {
  const aui = useAui();
  const empty = useAuiState((s) => s.thread.isEmpty);
  const running = useAuiState((s) => s.thread.isRunning);
  const listening = useAuiState((s) => s.composer.dictation != null);
  const thread = useAuiState((s) => s.threads.mainThreadId);
  const { isOpen, toggle } = usePanels();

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
              {SUGGESTIONS.map((s, i) => (
                <button key={s} type="button" className="chat-suggest" style={{ animationDelay: `${120 + i * 70}ms` }} onClick={() => aui.thread().append(s)}>
                  {s}
                </button>
              ))}
            </div>
          </>
        )}
        <ThreadPrimitive.Messages>{({ message }) => (message.role === "user" ? <Asked /> : <Answer />)}</ThreadPrimitive.Messages>
        <ThreadPrimitive.ViewportFooter className="chat-foot">
          <ComposerPrimitive.Root className="chat-composer">
            <div className="chat-attachments">
              <ComposerPrimitive.Attachments>{() => <Attached remove />}</ComposerPrimitive.Attachments>
            </div>
            <ComposerPrimitive.Input className="chat-input" rows={1} maxRows={10} autoFocus placeholder={empty ? "Describe an app" : "Ask for a change"} aria-label="Message" />
            <div className="chat-composer-bar">
              <ComposerPrimitive.AddAttachment asChild>
                <IconButton icon="add-01" label="Add files" tip="Add files" className="chat-add" />
              </ComposerPrimitive.AddAttachment>
              <span className="chat-composer-space" />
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
        </ThreadPrimitive.ViewportFooter>
      </ThreadPrimitive.Viewport>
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

/** A tool call as the design system's ToolCall row: its state, and what it does in words. A stopped answer leaves it struck out. */
function ToolRow({ toolName, args, result, isError, status }: ToolCallMessagePartProps) {
  const words = toolWords(toolName, args);
  const state = result !== undefined ? (isError ? "failed" : "done") : status.type === "running" ? "running" : "cancelled";
  return (
    <div className="chat-tool" data-state={state}>
      <span className="chat-tool-state">{state === "running" ? <span className="chat-spinner" role="img" aria-label="Running" /> : <Icon name={state === "done" ? "tick-02" : state === "failed" ? "alert-02" : "cancel-01"} />}</span>
      <span className="chat-tool-label">
        {state === "running" ? <span className="chat-shimmer">{words.doing}</span> : state === "failed" ? `Couldn't ${words.tried}: ${String(result)}` : state === "done" ? words.done : words.doing}
      </span>
    </div>
  );
}
