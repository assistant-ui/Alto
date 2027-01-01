// Outgoing message lifecycle on the page: optimistic pending sends and retries, draft reloads, uploads, and words
// rescued when a channel or thread is deleted while unsent.
import type { LiveWorker } from "@alto-os/sdk";
import { copyText } from "alto-ui/clipboard";
import { refusedAs } from "alto-ui/error-text";
import type { Toast } from "alto-ui/kit";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { StatewireSendError } from "statewire";
import type { State } from "../shared/community";
import { putBack, type Pending } from "./composer";
import { useUploads } from "./files";
import type { Send } from "./main";
import { sent as sentHere } from "./saw";
import { olderDrafts, onDrafts, unsent, type Answered } from "./unsent";

export function useSend({
  worker,
  state,
  send,
  me,
  canPostIn,
  problem,
  onNotice,
  onStreamDeleted,
}: {
  worker: LiveWorker;
  state: State;
  send: Send;
  me?: string;
  /** Whether the person may post in a channel or thread now. */
  canPostIn: (stream: string) => boolean;
  problem: (e: unknown) => void;
  onNotice: (text: string) => void;
  onStreamDeleted: (id: string) => void;
}) {
  const [pending, setPending] = useState<Pending[]>([]);
  /** Counts the messages put back in a composer, which then reads its draft again. */
  const [returned, setReturned] = useState(0);
  // Whose page it is comes a moment after it opens: their kept drafts then come into the composers.
  useLayoutEffect(() => {
    onDrafts(() => setReturned((n) => n + 1));
    return () => onDrafts(() => {});
  }, []);
  useLayoutEffect(() => {
    if (!me) return;
    olderDrafts(me);
    setReturned((n) => n + 1);
  }, [me]);

  function post(p: Pending) {
    sentHere(p.id);
    setPending((all) => [...all.filter((x) => x.id !== p.id), { ...p, status: "sending" }]);
    // The file has it. Still waiting a moment later, it was deleted before this page saw it.
    const sent = () => {
      setPending((all) => all.map((x) => (x.id === p.id ? { ...x, status: "sent" } : x)));
      setTimeout(() => setPending((all) => all.filter((x) => x.id !== p.id)), 2000);
    };
    send.send(p.channel, p.id, p.text, p.replyTo?.id, p.files?.map((f) => f.id), p.thread).then(sent, (e: unknown) => {
      if (p.files && e instanceof StatewireSendError && "code" in e.failure && e.failure.code === "no-file") {
        // Its files waited too long and were dropped, so no retry can send it: it goes back to be sent again, with the files uploaded anew.
        setPending((all) => all.filter((x) => x.id !== p.id));
        putBack(p);
        setReturned((n) => n + 1);
        onNotice("Not sent: its files had to be uploaded again. Send it once they are.");
        // Last: with other files waiting there may not be room for all of these, which it says.
        return uploads.add(p.thread ?? p.channel, p.files.map((f) => f.file));
      }
      // What it answers was deleted meanwhile: it goes without it.
      if (p.replyTo && refusedAs(e) === "bad-reply-to") return post({ ...p, replyTo: undefined });
      // Where it was written is gone: its words were said to be here still (below).
      if (!streams.current.has(p.thread ?? p.channel)) return;
      setPending((all) => all.map((x) => (x.id === p.id ? { ...x, status: "failed" } : x)));
      problem(e);
    });
  }

  /** What the person wrote somewhere that is gone, to copy: the page has no other place for it. */
  const [lost, setLost] = useState<Toast[]>([]);
  const keepLost = (what: string, text: string) => {
    const id = Date.now() + Math.random();
    const said = (label: string) => setLost((all) => all.map((t) => (t.id === id ? { ...t, action: { ...t.action!, label } } : t)));
    setLost((all) => [...all, { id, text: `${what} What you wrote is still here.`, detail: [...text].length > 80 ? `${[...text].slice(0, 80).join("")}…` : text, problem: true, action: { label: "Copy", stays: true, run: () => void copyText(text).then(() => said("Copied"), () => said("Couldn't copy")) } }]);
  };
  // Before what follows takes them.
  useEffect(() => void (unsent.sending = pending.filter((p) => p.status !== "sent").map((p) => ({ stream: p.thread ?? p.channel, text: p.text }))), [pending]);
  /** The channels and threads there are, by what they are called. */
  const streams = useRef(new Map<string, string>());
  useEffect(() => {
    const now = new Map([...state.channels.map((c) => [c.id, `#${c.name}`] as const), ...state.threads.map((t) => [t.id, `“${t.title}”`] as const)]);
    for (const [id, name] of streams.current) {
      if (now.has(id)) continue;
      const words = unsent.take(id, (post) => streams.current.has(post) || now.has(post));
      setPending((all) => (all.some((p) => p.status !== "sent" && (p.thread ?? p.channel) === id) ? all.filter((p) => p.status === "sent" || (p.thread ?? p.channel) !== id) : all));
      onStreamDeleted(id);
      for (const u of uploads.uploads) if (u.stream === id) uploads.remove(u);
      if (words) keepLost(`${name} was deleted.`, words);
    }
    streams.current = now;
  }, [state.channels, state.threads]);
  const uploads = useUploads(worker, (id) => send.discard(id), problem);
  // Refused where they may not write any more, no retry sends it: it goes back in the box, which keeps its words and says why. Once the last one on its way there is answered, so several stay in their order.
  useEffect(() => {
    const at = (p: Pending) => p.thread ?? p.channel;
    const shut = pending.filter((p) => p.status === "failed" && !canPostIn(at(p)) && !pending.some((q) => q.status === "sending" && at(q) === at(p)));
    if (!shut.length) return;
    setPending((all) => all.filter((p) => !shut.includes(p)));
    for (const p of shut.toReversed()) putBack(p);
    uploads.back(shut.flatMap((p) => p.files ?? []));
    setReturned((n) => n + 1);
  });
  const held = uploads.uploads.some((u) => canPostIn(u.stream)) || lost.length > 0;
  useEffect(() => void (unsent.held = held), [held]);

  const sendMessage = (channelId: string, streamId: string, text: string, replyTo?: Answered) => {
    const files = uploads.uploads.filter((u) => u.stream === streamId);
    post({ id: crypto.randomUUID(), channel: channelId, ...(streamId === channelId ? {} : { thread: streamId }), text, ...(replyTo ? { replyTo } : {}), ...(files.length ? { files } : {}), at: Date.now(), status: "sending" });
    uploads.sent(files.map((f) => f.id));
  };
  const arrived = (ids: string[]) => setPending((all) => all.filter((p) => !ids.includes(p.id)));
  const dismissLost = (id: number) => setLost((all) => all.filter((t) => t.id !== id));

  return { pending, returned, lost, uploads, post, sendMessage, arrived, keepLost, dismissLost };
}
