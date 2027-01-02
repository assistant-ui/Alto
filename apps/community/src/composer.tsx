import { ArrowUp02Icon, Attachment01Icon, Cancel01Icon } from "@hugeicons/core-free-icons";
import { commitFirst, composing, escapes } from "alto-ui/keys";
import { IconButton, LimitedField, pastedFiles } from "alto-ui/kit";
import { useEffect, useRef, useState, type ClipboardEvent, type KeyboardEvent } from "react";
import { LIMITS } from "../shared/community";
import { UploadTray, type Upload } from "./files";
import { useMentionPicker, type Mentionable } from "./mentions";
import { draftOf, replyOf, setDraft, setReply, type Answered } from "./unsent";

/** What a stream is to the view: its id, what it is called, and what its empty composer says. `slow`: its channel's slow mode, by the channel. */
export type Place = { id: string; label: string; hint: string; slow: { channel: string; seconds: number } };

/** A message on its way: shown at once, under its stream's newest, until the file has it. */
export type Pending = { id: string; channel: string; thread?: string; text: string; replyTo?: Answered; files?: Upload[]; at: number; status: "sending" | "sent" | "failed" };

/** A message's words being changed: Enter saves, Escape leaves them. `blank`: they may all go, as its files stay. */
export function EditField({ text, typed, blank, onTyped, onSave, onCancel }: { text: string; /** What was typed over it before the stream was left. */ typed?: string; blank: boolean; /** What is in the box, once it isn't the message's own words; undefined as it is saved or cancelled. */ onTyped: (text: string | undefined) => void; onSave: (text: string) => Promise<void>; onCancel: () => void }) {
  const [draft, setDraft] = useState(typed ?? text);
  const { length } = [...draft];
  const ready = length <= LIMITS.chars && (blank || !!draft.trim());
  const box = useRef<HTMLTextAreaElement>(null);
  const [was] = useState(text);
  useEffect(() => onTyped(draft === was ? undefined : draft), [draft]);
  useEffect(() => {
    const el = box.current!;
    el.focus();
    el.setSelectionRange(el.value.length, el.value.length);
  }, []);
  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (escapes(e)) (e.preventDefault(), onCancel());
    if (e.key === "Enter" && !e.shiftKey && !composing(e) && !commitFirst(e)) (e.preventDefault(), ready && void onSave(draft));
  };
  return (
    <div className="edit">
      <LimitedField length={length} most={LIMITS.chars} to="save it">
        <label className="field">
          <textarea ref={box} aria-label="Message" rows={2} value={draft} onChange={(e) => setDraft(e.target.value)} onKeyDown={onKey} />
        </label>
      </LimitedField>
      <p className="quiet">
        Escape to <button type="button" className="link" onClick={onCancel}>cancel</button>, Enter to <button type="button" className="link" disabled={!ready} onClick={() => void onSave(draft)}>save</button>
      </p>
    </div>
  );
}

/** When the person last wrote from this page in each channel in slow mode, for its wait. The file keeps its own. */
const sentAt = new Map<string, number>();

/** Seconds left of a channel's slow mode, counting down. */
function useSlow(channel: string, slow: number): number {
  const [, tick] = useState(0);
  const left = slow ? Math.max(0, Math.ceil(((sentAt.get(channel) ?? 0) + slow * 1000 - Date.now()) / 1000)) : 0;
  useEffect(() => {
    if (!left) return;
    const soon = setTimeout(() => tick((n) => n + 1), 1000);
    return () => clearTimeout(soon);
  });
  return left;
}

/** Puts a message's words back in its stream's composer, before what was typed since: a reply still, to what those answer if they do. It never went, so slow mode doesn't count it. */
export function putBack(p: Pending) {
  const stream = p.thread ?? p.channel;
  setDraft(stream, [p.text, draftOf(stream)].filter(Boolean).join("\n"), replyOf(stream) ?? p.replyTo);
  sentAt.delete(p.channel);
}

export function Composer({ place, closed, returned, mentionable, replying, replyName, replyAgent, onCancelReply, uploads, dropping, onAttach, onRetryUpload, onRemoveUpload, onSend }: {
  place: Place;
  /** Why they can't post here any more, for words that were typed before. */
  closed?: string;
  returned: number;
  mentionable: Mentionable[];
  replying?: Answered;
  replyName: string;
  /** The name of the agent it answers, which hears of it only if it is mentioned: so the reply starts with that. */
  replyAgent?: string;
  onCancelReply: () => void;
  uploads: Upload[];
  /** Files are being dragged over the page. */
  dropping: boolean;
  onAttach: (files: File[]) => void;
  onRetryUpload: (u: Upload) => void;
  onRemoveUpload: (u: Upload) => void;
  onSend: (text: string) => void;
}) {
  const { channel, seconds: slow } = place.slow;
  const [text, setText] = useState(() => draftOf(place.id));
  const wait = useSlow(channel, slow);
  const hint = wait ? `Slow mode: you can write again in ${wait} s` : slow ? `${place.hint} (slow mode: one every ${slow < 60 ? `${slow} s` : `${slow / 60} min`})` : place.hint;
  const box = useRef<HTMLTextAreaElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const mention = useMentionPicker(box, text, setText, mentionable);
  // A message waits for its files: one still uploading, or that didn't, is sent or taken off first.
  const uploading = uploads.some((u) => u.status !== "done");
  const { length } = [...text];
  const long = length > LIMITS.chars;
  const tooMany = uploads.length > LIMITS.files;
  const ready = !closed && !uploading && !tooMany && !long && !wait && (!!text.trim() || uploads.length > 0);
  /** What the draft answers. With neither words nor files there is no draft, and another window's stays as it is. */
  const to = text || uploads.length ? replying : undefined;
  /** The draft as the box last read or kept it: only a change is kept. The box is there before it is known whose the kept ones are. */
  const same = useRef({ text, to: to?.id });
  useEffect(() => {
    const was = same.current;
    same.current = { text, to: to?.id };
    if (text !== was.text) setDraft(place.id, text, to);
    else if (to?.id !== was.to) setReply(place.id, to);
  }, [place.id, text, to?.id]);
  // A message put back is in the draft by now.
  useEffect(() => {
    setText((same.current.text = draftOf(place.id)));
    // Gone with a sign-out: what they answered goes along.
    if (text && !same.current.text) onCancelReply();
  }, [returned]);
  useEffect(() => {
    if (!replying) return;
    box.current?.focus();
    if (!replyAgent) return;
    const tag = `@${replyAgent}`;
    setText((t) => (t.includes(tag) ? t : `${tag} ${t}`));
    // Not replying after all, with nothing written yet.
    return () => setText((t) => (t.trim() === tag ? "" : t));
  }, [replying?.id]);
  function send() {
    if (!ready) return;
    if (slow) sentAt.set(channel, Date.now());
    onSend(text);
    setText("");
  }
  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (mention.onKey(e)) return;
    if (escapes(e) && replying) (e.preventDefault(), onCancelReply());
    if (e.key === "Enter" && !e.shiftKey && !composing(e) && !commitFirst(e)) (e.preventDefault(), send());
  };
  /** A pasted screenshot or file. */
  const onPaste = (e: ClipboardEvent) => {
    const files = pastedFiles(e);
    if (!files.length || closed) return;
    e.preventDefault();
    onAttach(files);
  };
  return (
    <form className="composer" aria-label="Write" onSubmit={(e) => (e.preventDefault(), send())}>
      {mention.list}
      {replying && (
        <div className="composer-reply">
          <span>
            Replying to <b>{replyName}</b>
          </span>
          <IconButton icon={Cancel01Icon} label="Don't reply" size={16} onClick={onCancelReply} />
        </div>
      )}
      {uploads.length > 0 && <UploadTray uploads={uploads} onRetry={onRetryUpload} onRemove={onRemoveUpload} />}
      <div className="field composer-field" data-dropping={dropping || undefined}>
        <IconButton icon={Attachment01Icon} label="Attach files" side="top" className="attach" disabled={!!closed} onClick={() => picker.current?.click()} />
        <input ref={picker} type="file" multiple hidden onChange={(e) => {
          onAttach([...(e.target.files ?? [])]);
          // The same file may be picked again.
          e.target.value = "";
        }} />
        <LimitedField length={length} most={LIMITS.chars}>
          <textarea ref={box} aria-label="Message" rows={1} placeholder={dropping ? "Drop to attach" : hint} value={text} onChange={(e) => setText(e.target.value)} onKeyDown={onKey} onPaste={onPaste} {...mention.props} />
          <IconButton type="submit" icon={ArrowUp02Icon} label={uploading ? "Send, once the files are uploaded" : wait ? `Send in ${wait} s` : "Send"} className="send" disabled={!ready} />
        </LimitedField>
        {tooMany && <p className="too-long" role="status">A message takes at most {LIMITS.files} files.</p>}
      </div>
      {closed && <p className="composer-note">{closed}</p>}
    </form>
  );
}
