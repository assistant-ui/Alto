import type { StatewireHost } from "statewire/host";
import { channelName, LIMITS, moveChannel, place, SLOW, type Category, type Channel, type Saw } from "../../shared/community";
import type { ChannelSettings, Commands, CommunityDeps } from "./host";
import { checkId, reject, tagsOf, text, wait } from "./validate";

type ChannelCommands = Pick<Commands, "channelNew" | "channelEdit" | "channelMove" | "channelDelete" | "categoryNew" | "categoryRename" | "categoryMove" | "categoryDelete">;

export function channelCommands({
  file,
  state,
  admin,
  note,
  unchanged,
  unchangedParts,
  isLate,
  channelOf,
  unmount,
  unreadGone,
  freshStream,
  siblings,
}: CommunityDeps): ChannelCommands {
  const categoryOf = (id: unknown): Category => state.categories.find((c) => c.id === id) ?? reject("No such category here.", "not-found");
  /** A channel's name as it is kept, checked: not empty, not too long, not another channel's. */
  const nameFor = (raw: unknown, self?: string): string => {
    const name = typeof raw === "string" ? channelName(raw) : "";
    if (!name) reject("A channel's name needs a letter or a digit.", "bad-name");
    if ([...name].length > LIMITS.name) reject(`A channel's name is at most ${LIMITS.name} characters.`, "bad-name");
    if (state.channels.some((c) => c.name === name && c.id !== self)) reject(`There is a #${name} already.`, "taken");
    return name;
  };
  /** Where `moved` goes in `list`: after the one it was put after, while that is there. */
  const indexIn = (list: { id: string }[], moved: { id: string }, index: number, after: unknown): number => {
    if (after === null) return 0;
    const at = list.filter((t) => t.id !== moved.id).findIndex((t) => t.id === after);
    return at < 0 ? index : at + 1;
  };
  /** A channel's name and settings once `changes` are made: every part checked before any is taken. */
  const settingsOf = (c: Channel, changes?: ChannelSettings & { name?: string }) => {
    if (changes?.tags !== undefined && !c.forum) reject("Only a forum has tags.", "not-forum");
    return {
      name: changes?.name !== undefined ? nameFor(changes.name, c.id) : c.name,
      topic: changes?.topic !== undefined ? text(changes.topic, LIMITS.topic, "A topic") : c.topic,
      adminsOnly: changes?.adminsOnly !== undefined ? changes.adminsOnly === true : c.adminsOnly,
      slow: changes?.slow !== undefined ? (SLOW.find((s) => s === changes.slow) ?? reject(`Slow mode waits ${SLOW.map(wait).join(", ")}.`, "bad-slow")) : c.slow,
      tags: changes?.tags !== undefined ? tagsOf(changes.tags) : [...c.tags],
    };
  };

  const handlers: ChannelCommands & ThisType<StatewireHost.Ctx> = {
    channelNew(id: string, name: string, category: string | null, forum = false, settings?: ChannelSettings, saw?: Saw) {
      admin(this, "make channels");
      checkId(id, "channel");
      forum = forum === true;
      const had = state.channels.find((c) => c.id === id);
      if (had) {
        // Sent again after its answer was lost, it is as it was sent last, unless somebody else changed it meanwhile.
        if (saw && file.store.changedSince(`channel:${id}`, { v: 0, page: saw.page })) return { id };
        if (category !== null) categoryOf(category);
        if (had.forum !== forum && had.last) reject(`#${had.name} was made, and someone wrote in it: what kind it is stays.`, "not-empty");
        const next = settingsOf({ ...had, forum, ...(!forum && { tags: [] }) }, { name, ...settings });
        Object.assign(had, { ...next, forum, ...(had.category !== category && { category, pos: siblings(category).length }) });
        file.store.setChannel(had);
        return { id };
      }
      freshStream(id);
      if (state.channels.length >= LIMITS.channels) reject(`A community has at most ${LIMITS.channels} channels.`, "full");
      if (category !== null) categoryOf(category);
      const c: Channel = { id, name: "", topic: "", forum, tags: [], category, pos: siblings(category).length, adminsOnly: false, slow: 0, at: Date.now() };
      Object.assign(c, settingsOf(c, { name, ...settings }));
      file.store.addChannel(c);
      state.channels.push(c);
      note(saw, `channel:${id}:name`);
      return { id };
    },
    channelEdit(id: string, changes: ChannelSettings & { name?: string }, saw?: Saw) {
      admin(this, "change channels");
      const c = channelOf(id);
      const next = settingsOf(c, changes);
      const parts = (Object.keys(next) as (keyof typeof next)[]).filter((part) => JSON.stringify(next[part]) !== JSON.stringify(c[part]));
      const names = { name: "name", topic: "topic", adminsOnly: "“Only admins post”", slow: "slow mode", tags: "tags" };
      unchangedParts(saw, `channel:${c.id}`, parts, names, (part) => (part === "name" ? `Someone renamed it since, so it stays #${c.name}.` : `Someone changed #${c.name}'s settings since, so they stay.`));
      Object.assign(c, next);
      file.store.setChannel(c);
      return { id: c.id };
    },
    channelMove(id: string, category: string | null, index: number, saw?: Saw & { after?: string | null }) {
      admin(this, "move channels");
      const c = channelOf(id);
      if (category !== null) categoryOf(category);
      if (!Number.isFinite(index)) reject("index is a number.", "bad-index");
      unchanged(saw, `channel:${c.id}:place`, `Someone moved #${c.name} since, so it stays where it is.`);
      note(saw, `channel:${c.id}:place`);
      moveChannel(state.channels, c, category, indexIn(siblings(category), c, index, saw?.after), (t) => file.store.setChannel(t));
      file.store.setChannel(c);
      return { id: c.id };
    },
    channelDelete(id: string, saw?: Saw) {
      admin(this, "delete channels");
      const c = state.channels.find((ch) => ch.id === id);
      if (!c) return { deleted: String(id) };
      if (c.id === state.community.welcome) reject(`#${c.name} is where new members land, so it stays.`, "welcome");
      unchanged(saw, `channel:${id}:name`, `Someone renamed it #${c.name} since, so it stays.`);
      if (isLate(this, saw)) {
        unchanged(saw, `channel:${id}`, `Someone changed #${c.name} since, so it stays.`);
        if (file.store.wroteSince("channel", id, saw)) reject(`Someone wrote in #${c.name} since, so it stays.`, "changed");
      }
      const { category } = c;
      const streams = [id, ...state.threads.filter((t) => t.channel === id).map((t) => t.id)];
      file.store.removeChannel(id);
      void file.files.sweep();
      state.channels = state.channels.filter((ch) => ch.id !== id);
      state.threads = state.threads.filter((t) => t.channel !== id);
      state.pins = state.pins.filter((p) => p.channel !== id);
      for (const marks of Object.values(state.reads)) for (const s of streams) delete marks[s];
      unreadGone();
      for (const a of state.agents.filter((x) => x.channels.includes(id))) {
        a.channels = a.channels.filter((ch) => ch !== id);
        file.store.setAgent(a);
      }
      siblings(category).forEach((t, i) => t.pos !== i && ((t.pos = i), file.store.setChannel(t)));
      for (const s of streams) unmount(s);
      return { deleted: id };
    },
    categoryNew(id: string, name: string, saw?: Saw) {
      admin(this, "make categories");
      checkId(id, "category");
      const had = state.categories.find((c) => c.id === id);
      if (had) {
        // Sent again, it may be named otherwise by now; not where somebody else changed it meanwhile.
        if (saw && file.store.changedSince(`category:${id}`, { v: 0, page: saw.page })) return { id };
        had.name = text(name, LIMITS.categoryName, "A category's name", true);
        file.store.setCategory(had);
        return { id };
      }
      if (state.categories.length >= LIMITS.categories) reject(`A community has at most ${LIMITS.categories} categories.`, "full");
      const c: Category = { id, name: text(name, LIMITS.categoryName, "A category's name", true), pos: state.categories.length };
      file.store.addCategory(c);
      state.categories.push(c);
      note(saw, `category:${id}:name`);
      return { id };
    },
    categoryRename(id: string, name: string, saw?: Saw) {
      admin(this, "rename categories");
      const c = categoryOf(id);
      const next = text(name, LIMITS.categoryName, "A category's name", true);
      if (next === c.name) return { id };
      unchanged(saw, `category:${id}:name`, `Someone renamed it since, so it stays “${c.name}”.`);
      note(saw, `category:${id}:name`);
      c.name = next;
      file.store.setCategory(c);
      return { id };
    },
    categoryMove(id: string, index: number, saw?: Saw & { after?: string | null }) {
      admin(this, "move categories");
      const c = categoryOf(id);
      if (!Number.isFinite(index)) reject("index is a number.", "bad-index");
      unchanged(saw, `category:${id}:place`, `Someone moved ${c.name} since, so it stays where it is.`);
      note(saw, `category:${id}:place`);
      const all = [...state.categories].sort((a, b) => a.pos - b.pos);
      place(all, c, indexIn(all, c, index, saw?.after), (t) => file.store.setCategory(t));
      return { id };
    },
    /** A category goes; its channels stay, above every category. */
    categoryDelete(id: string, saw?: Saw) {
      admin(this, "delete categories");
      const c = state.categories.find((x) => x.id === id);
      if (!c) return { deleted: String(id) };
      unchanged(saw, `category:${id}:name`, `Someone renamed it “${c.name}” since, so it stays.`);
      // Its channels stay, but whoever just put one there wanted it in there.
      for (const ch of siblings(id)) unchanged(saw, `channel:${ch.id}:place`, `Someone put #${ch.name} in ${c.name} since, so it stays.`);
      const top = siblings(null).length;
      siblings(id).forEach((ch, i) => {
        ch.category = null;
        ch.pos = top + i;
        note(saw, `channel:${ch.id}:place`);
        file.store.setChannel(ch);
      });
      file.store.removeCategory(id);
      state.categories = state.categories.filter((x) => x.id !== id);
      [...state.categories].sort((a, b) => a.pos - b.pos).forEach((x, i) => x.pos !== i && ((x.pos = i), file.store.setCategory(x)));
      return { deleted: id };
    },
  };
  return handlers;
}
