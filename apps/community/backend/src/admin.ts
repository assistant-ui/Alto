import type { StatewireHost } from "statewire/host";
import { nameKey } from "../../../../packages/protocol/src/file-names";
import { AGENT_ID, AGENT_RULES, agentName, LIMITS, type Agent, type Saw } from "../../shared/community";
import { PARTS_CHARS, type CopyPart } from "../../shared/copy-format";
import { EVERYONE_NAME } from "../../shared/mentions";
import { BadCopy, Import } from "./copy";
import type { Commands, CommunityDeps } from "./host";
import { checkId, reject, text } from "./validate";

type AdminCommands = Pick<Commands, "communityEdit" | "importPart" | "importDone" | "agentAdd" | "agentEdit" | "agentRemove" | "agentsGone" | "setAdmin" | "kick" | "unkick">;

export function adminCommands({
  file,
  state,
  mounted,
  open,
  rankOf,
  admin,
  writer,
  note,
  unchanged,
  unchangedParts,
  remount,
  unmount,
  live,
  endAgent,
  refresh,
  line,
}: CommunityDeps): AdminCommands {
  /** Tells an agent where it is and what it may do there. */
  const sayBound = (a: Agent) =>
    file.events.emit("bound", { session: state.sessions[a.by]![a.id]!, name: a.name, channels: a.channels.flatMap((id) => state.channels.filter((c) => c.id === id).map((c) => ({ id, name: c.name }))), hears: a.mode, rules: AGENT_RULES, at: a.at });
  /** The channels an agent is given, checked. */
  const channelsFor = (raw: unknown): string[] => {
    if (!Array.isArray(raw) || !raw.length) reject("Pick at least one channel for it.", "no-channel");
    return [...new Set((raw as unknown[]).map((id) => state.channels.find((c) => c.id === id)?.id ?? reject("One of those channels is gone.", "not-found")))];
  };
  const modeFor = (raw: unknown): Agent["mode"] => (raw === "all" || raw === "mentions" ? raw : reject("An agent hears mentions, or all.", "bad-mode"));
  /** Refuses a copy in a community that is in use, and what came of it so far goes. */
  const onlyNew = () => {
    if (file.store.isNew()) return;
    file.store.dropParts();
    reject("A copy goes into a new community. This one has messages, channels or agents of its own already.", "not-new");
  };

  /** The copy's parts go once the command is over: what a refused one deletes comes back with the rest (wholeCommands). */
  const dropPartsAfter = () => void Promise.resolve().then(() => file.store.dropParts());

  const handlers: AdminCommands & ThisType<StatewireHost.Ctx> = {
    communityEdit(changes: { name?: string; about?: string }, saw?: Saw) {
      admin(this, "change the community");
      const next = { ...state.community };
      if (changes?.name !== undefined) next.name = text(changes.name, LIMITS.communityName, "A community's name", true);
      if (changes?.about !== undefined) next.about = text(changes.about, LIMITS.about, "What it is about");
      const parts = (["name", "about"] as const).filter((part) => next[part] !== state.community[part]);
      unchangedParts(saw, "community", parts, { name: "name", about: "description" }, (part) => (part === "name" ? `Someone renamed it since, so it stays “${state.community.name}”.` : "Someone changed what it is about since, so that stays."));
      file.store.setCommunity(next);
      Object.assign(state.community, next);
      return {};
    },
    /** Part `at` of a copy the owner brings in (copy.ts), kept until importDone takes them all. */
    importPart(copy: string, at: number, part: CopyPart) {
      if (rankOf(this) !== "owner") reject("Only the owner brings a copy in.", "forbidden");
      checkId(copy, "copy");
      if (file.store.part(copy, -1) !== undefined) return {};
      onlyNew();
      if (!Number.isSafeInteger(at) || at < 0 || !Array.isArray(part?.items)) reject("That isn't a part of a copy.", "bad-part");
      let size: number;
      try {
        size = file.store.addPart(copy, at, JSON.stringify({ of: part.of, items: part.items }));
      } catch (e) {
        // No room for it: the page sends no more, so those before it go too.
        dropPartsAfter();
        throw e;
      }
      if (size > PARTS_CHARS) {
        file.store.dropParts();
        reject("That copy is too large to bring in.", "too-big");
      }
      return {};
    },
    /** Every part of the copy is here: the community becomes what it says, all of it or nothing. */
    importDone(copy: string, parts: number) {
      if (rankOf(this) !== "owner") reject("Only the owner brings a copy in.", "forbidden");
      checkId(copy, "copy");
      // Sent again after it was done: it is.
      if (file.store.part(copy, -1) !== undefined) return {};
      onlyNew();
      const owner = String(this.caller.auth);
      try {
        file.atomic(() => {
          const into = new Import(file.store, Date.now());
          for (let at = 0; at < parts; at++) into.add(JSON.parse(file.store.part(copy, at) ?? reject("A part of the copy didn't arrive. Bring it in again.", "bad-part")) as CopyPart);
          into.done(owner);
          file.store.dropParts();
          file.store.addPart(copy, -1, "");
        });
      } catch (e) {
        dropPartsAfter();
        if (e instanceof BadCopy) reject(e.message, "bad-copy");
        throw e;
      }
      const { here: _, removed: __, touched: ___, members: ____, ...now } = file.store.pageState();
      Object.assign(state, now);
      for (const id of [...mounted]) if (state.channels.some((c) => c.id === id) || state.threads.some((t) => t.id === id)) remount(id);
        else unmount(id);
      void refresh();
      return {};
    },
    /** One of the caller's agent sessions (alto.agents, on their page) joins as an agent. */
    agentAdd(id: string, session: string, agent: { name: string; provider: string; channels: string[]; mode: Agent["mode"] }) {
      admin(this, "add agents");
      const by = writer(this, "add agents").id;
      if (typeof id !== "string" || !AGENT_ID.test(id)) reject("An agent's id is agent- and up to 34 letters, digits or dashes.", "bad-id");
      if (typeof session !== "string" || !/^as_[A-Za-z0-9_-]{22}$/.test(session)) reject("Send the session alto.agents gave.", "bad-session");
      const had = file.store.agentIn(session, by);
      if (had) return had === id ? { id } : reject(`That session is an agent here already: ${state.agents.find((a) => a.id === had)!.name}.`, "taken");
      if (state.agents.some((a) => a.id === id)) reject("That id is taken. Send a new one.", "taken");
      if (live().length >= LIMITS.agents) reject(`A community has at most ${LIMITS.agents} agents. Remove one first.`, "full");
      const name = agentName(text(agent?.name, LIMITS.agentName, "An agent's name", true)) || reject("An agent's name needs some words.", "empty");
      const taken = [EVERYONE_NAME, ...state.members.filter((m) => m.role).map((m) => m.name ?? m.id), ...live().map((a) => a.name)];
      if (taken.some((n) => nameKey(n) === nameKey(name))) reject(`Someone here is called ${name} already. Give the agent another name.`, "taken");
      const a: Agent = { id, name, provider: agentName(String(agent?.provider ?? "")).slice(0, 80), by, channels: channelsFor(agent?.channels), mode: modeFor(agent?.mode), at: Date.now() };
      file.store.addAgent(a, session);
      state.agents.push(a);
      const sessions = file.store.sessions();
      state.sessions[by] = sessions[by]!;
      sayBound(a);
      return { id };
    },
    /** Its channels and what it hears: whoever added it, as it is their computer that more would reach. */
    agentEdit(id: string, changes: { channels?: string[]; mode?: Agent["mode"] }, saw?: Saw) {
      admin(this, "change agents");
      const a = live().find((x) => x.id === id) ?? reject("That agent isn't here any more.", "not-found");
      if (a.by !== this.caller.auth) reject("Only who added an agent changes it.", "forbidden");
      const next = { channels: changes?.channels === undefined ? [...a.channels] : channelsFor(changes.channels), mode: changes?.mode === undefined ? a.mode : modeFor(changes.mode) };
      const parts = (["channels", "mode"] as const).filter((part) => JSON.stringify([next[part]].flat().sort()) !== JSON.stringify([a[part]].flat().sort()));
      for (const part of parts) unchanged(saw, `agent:${id}:${part}`, `You changed ${a.name} somewhere else since, so that stays.`);
      note(saw, ...parts.map((part) => `agent:${id}:${part}`));
      Object.assign(a, next);
      file.store.setAgent(a);
      sayBound(a);
      return { id };
    },
    /** An agent goes; the page of whoever added it ends its session, or closes the community there (`sessions`). */
    agentRemove(id: string) {
      const me = writer(this, "remove agents");
      const a = state.agents.find((x) => x.id === id) ?? reject("No such agent here.", "not-found");
      if (a.by !== me.id && rankOf(this) !== "owner") reject("Only the owner and who added an agent remove it.", "forbidden");
      endAgent(a);
      return { id };
    },
    /** These sessions of the caller's ended, or have the community open no longer: their page heard so from Alto. */
    agentsGone(sessions: string[]) {
      if (!Array.isArray(sessions)) reject("Send the sessions' ids.", "bad-session");
      const own = state.sessions[String(this.caller.auth)] ?? {};
      for (const a of state.agents.filter((x) => own[x.id] !== undefined && sessions.includes(own[x.id]!))) endAgent(a, true);
      return {};
    },
    setAdmin(user: string, on: boolean, saw?: Saw) {
      if (rankOf(this) !== "owner") reject("Only the owner makes and unmakes admins.", "forbidden");
      const m = state.members.find((x) => x.id === user && x.role);
      if (!m) reject("They aren't in this community.", "not-found");
      if (m!.role !== "editor") reject(m!.role === "owner" ? "The owner is more than an admin already." : "Guests can't be admins. Make them an editor in Share first.", "not-editor");
      if (m!.admin === (on === true)) return { user: m!.id };
      unchanged(saw, `person:${m!.id}`, `${m!.name ?? "Their"}${m!.name ? "'s" : ""} role was changed since, so it stays.`);
      note(saw, `person:${m!.id}`);
      file.store.setAdmin(m!.id, on === true, Date.now());
      m!.admin = on === true;
      return { user: m!.id };
    },
    /** Someone goes: refused from now on, their pages ended. The owner's page takes them off the file (`removed`). */
    kick(user: string, saw?: Saw) {
      admin(this, "remove people");
      const m = state.members.find((x) => x.id === user && x.role);
      if (!m) return state.members.some((x) => x.id === user) ? { user } : reject("They aren't in this community.", "not-found");
      if (m.role === "owner") reject("The owner can't be removed.", "forbidden");
      if (m.admin && rankOf(this) !== "owner") reject("Only the owner removes an admin.", "forbidden");
      unchanged(saw, `person:${m.id}`, `${m.name ?? "They"} ${m.name ? "was" : "were"} let back in or given another role since, so they stay.`);
      note(saw, `person:${m.id}`);
      const at = Date.now();
      file.store.setRemoved(m.id, at);
      state.removed![m.id] = { ...(m.name ? { name: m.name } : {}), at, onFile: true };
      m.role = null;
      m.admin = false;
      line(m.id, "removed", at);
      file.store.dropUnsent(m.id);
      file.store.forgetUnread(m.id);
      delete state.mentions[m.id];
      for (const a of live().filter((x) => x.by === m.id)) endAgent(a);
      void file.files.sweep();
      for (const attach of open.get(m.id)?.values() ?? []) attach?.revoke();
      return { user };
    },
    unkick(user: string, saw?: Saw) {
      if (rankOf(this) !== "owner") reject("Only the owner lets someone back in.", "forbidden");
      if (!file.store.isRemoved(user)) return { user: String(user) };
      unchanged(saw, `person:${user}`, "They were removed again since, so they stay out.");
      note(saw, `person:${user}`);
      file.store.setRemoved(user, null);
      delete state.removed![user];
      void refresh();
      return { user };
    },
  };
  return handlers;
}
