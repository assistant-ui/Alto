// Unread tracking, mentionable picker list, and live mention toast notifications for the open community page.
import type { Toast } from "alto-ui/kit";
import { useEffect, useRef, useState } from "react";
import type { Agent, Channel, State, Thread, Unread } from "../shared/community";
import { EVERYONE } from "../shared/mentions";
import type { Mentionable } from "./mentions";

export function useMentions({
  state,
  mentions,
  marks,
  me,
  channel,
  thread,
  agents,
  isAdmin,
  nameOf,
  onShow,
}: {
  state: State;
  mentions: Unread[];
  marks: Record<string, number>;
  me?: string;
  channel?: Channel;
  thread?: Thread;
  agents: Agent[];
  isAdmin: boolean;
  nameOf: (id: string) => string;
  onShow: (channel: Channel, mention: Unread, inThread?: Thread) => void;
}) {
  const named = new Set(mentions.map((m) => m.stream));
  /** A thread that has something new for the person: they follow it (they have a marker in it), or it mentions them. */
  const unreadThread = (t: Thread) => t.id !== thread?.id && (named.has(t.id) || (!!t.last && marks[t.id] !== undefined && t.last.author !== me && t.last.n > marks[t.id]!));
  // Counted once as the page is drawn, with every message that comes: each channel's row asks, and a community has thousands of threads.
  const threads = new Map(state.threads.map((t) => [t.id, t]));
  /** The channel a stream is or is in. */
  const channelOf = (stream: string) => threads.get(stream)?.channel ?? stream;
  const counts = new Map<string, number>();
  for (const m of mentions) counts.set(channelOf(m.stream), (counts.get(channelOf(m.stream)) ?? 0) + 1);
  const mentionsIn = (c: Channel) => counts.get(c.id) ?? 0;
  const withNews = new Set(state.threads.filter(unreadThread).map((t) => t.channel));
  const unread = (c: Channel) => c.id !== channel?.id && ((!!c.last && c.last.author !== me && c.last.n > (marks[c.id] ?? 0)) || withNews.has(c.id));

  // A mention that comes while the page is open says so, unless what it is in is in view; it goes once it is read, or after a while.
  const [news, setNews] = useState<Unread[]>([]);
  const known = useRef(new Set(mentions.map((m) => m.id))).current;
  useEffect(() => {
    const fresh = mentions.filter((m) => !known.has(m.id));
    for (const m of fresh) known.add(m.id);
    const elsewhere = fresh.filter((m) => m.stream !== channel?.id && m.stream !== thread?.id);
    if (elsewhere.length) setNews((all) => [...all, ...elsewhere].slice(-3));
  }, [mentions]);
  useEffect(() => {
    if (!news.length) return;
    const soon = setTimeout(() => setNews((all) => all.slice(1)), 8000);
    return () => clearTimeout(soon);
  }, [news]);
  const mentionToasts = news.filter((n) => mentions.some((m) => m.id === n.id)).map((n): Toast => {
    const inThread = threads.get(n.stream);
    const c = state.channels.find((x) => x.id === channelOf(n.stream));
    return {
      id: n.n,
      text: `${nameOf(n.author)} mentioned you in ${inThread ? inThread.title : `#${c?.name}`}`,
      action: {
        label: "Show",
        run: () => {
          if (!c) return;
          onShow(c, n, inThread);
        },
      },
    };
  });
  const mentionable: Mentionable[] = [...state.members.filter((m) => m.role && m.id !== me).map((m) => ({ id: m.id, name: m.name ?? m.id, image: m.image })), ...agents.map((a) => ({ id: a.id, name: a.name, agent: true })), ...(isAdmin ? [{ id: EVERYONE, name: "everyone" }] : [])];
  const dismissMention = (id: number) => setNews((all) => all.filter((m) => m.n !== id));

  return { unreadThread, mentionsIn, unread, mentionable, mentionToasts, dismissMention };
}
