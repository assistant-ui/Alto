import type { Statewire } from "statewire";
import type { Commands } from "../backend/src/host";
import { channelName, inOrder, moveChannel, place, type State } from "../shared/community";

/** The person this page is (the host's me), for optimistic: their own read marker moves at once. */
let self: string | undefined;

export function setOptimisticSelf(id: string) {
  self = id;
}

/** This page's changes the file hasn't answered yet: what it renames, makes or reads shows at once. */
export function optimistic(draft: State, command: Statewire.Command<Commands>) {
  if (command.method === "seen") {
    const [stream, id] = command.params;
    const last = (draft.channels.find((c) => c.id === stream) ?? draft.threads.find((t) => t.id === stream))?.last;
    if (self && last?.id === id) {
      draft.reads[self] ??= {};
      draft.reads[self]![stream] = Math.max(draft.reads[self]![stream] ?? 0, last.n);
      if (draft.mentions[self]) draft.mentions[self] = draft.mentions[self].filter((m) => m.stream !== stream || m.n > last.n);
    }
  }
  if (command.method === "channelNew") {
    const [id, name, category, forum = false, settings] = command.params;
    if (!draft.channels.some((c) => c.id === id)) draft.channels.push({ id, name: channelName(name), topic: settings?.topic?.trim() ?? "", forum, tags: [], category, pos: draft.channels.filter((c) => c.category === category).length, adminsOnly: !!settings?.adminsOnly, slow: settings?.slow ?? 0, at: Date.now() });
  }
  if (command.method === "channelEdit") {
    const [id, changes] = command.params;
    const c = draft.channels.find((ch) => ch.id === id);
    if (c && changes.name !== undefined) c.name = channelName(changes.name) || c.name;
    if (c && changes.topic !== undefined) c.topic = changes.topic.trim();
    if (c && changes.adminsOnly !== undefined) c.adminsOnly = changes.adminsOnly;
    if (c && changes.slow !== undefined) c.slow = changes.slow;
  }
  if (command.method === "channelMove") {
    const [id, category, index] = command.params;
    const c = draft.channels.find((ch) => ch.id === id);
    if (c) moveChannel(draft.channels, c, category, index);
  }
  if (command.method === "categoryMove") {
    const [id, index] = command.params;
    const c = draft.categories.find((x) => x.id === id);
    if (c) place(inOrder(draft.categories), c, index);
  }
  if (command.method === "threadEdit") {
    const [id, changes] = command.params;
    const t = draft.threads.find((x) => x.id === id);
    if (t && changes.title !== undefined) t.title = changes.title.trim() || t.title;
    if (t && changes.tags !== undefined) t.tags = changes.tags;
    if (t && changes.solved !== undefined) t.solved = changes.solved;
    if (t && changes.locked !== undefined) t.locked = changes.locked;
  }
  if (command.method === "pin") {
    const [id, on] = command.params;
    if (!on) draft.pins = draft.pins.filter((p) => p.message !== id);
  }
  if (command.method === "categoryNew") {
    const [id, name] = command.params;
    if (!draft.categories.some((c) => c.id === id)) draft.categories.push({ id, name: name.trim(), pos: draft.categories.length });
  }
  if (command.method === "categoryRename") {
    const [id, name] = command.params;
    const c = draft.categories.find((x) => x.id === id);
    if (c) c.name = name.trim();
  }
  if (command.method === "communityEdit") {
    const [changes] = command.params;
    if (changes.name !== undefined) draft.community.name = changes.name.trim();
    if (changes.about !== undefined) draft.community.about = changes.about.trim();
  }
  if (command.method === "setAdmin") {
    const [user, on] = command.params;
    const m = draft.members.find((x) => x.id === user);
    if (m) m.admin = on;
  }
}
