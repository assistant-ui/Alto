import type { AgentSession } from "@alto-os/sdk";
import { errorText, refusedAs } from "alto-ui/error-text";
import { ChoiceField, Confirm, Switch, TooLong } from "alto-ui/kit";
import type { useOnce } from "alto-ui/once";
import { useRef, useState } from "react";
import { channelName, LIMITS, SLOW, suggestedTitle, type Agent, type Category, type Channel, type Member, type Message, type Removed, type State, type Thread } from "../shared/community";
import { AgentDialog } from "./agents";
import { DialogTextField, FormDialog } from "./form";
import { PostDialog, ThreadDialog } from "./forum";
import type { Send } from "./main";
import type { Mentionable } from "./mentions";
import { saw, sawAll, sent as sentHere } from "./saw";

/** The open dialog: a channel's or category's (making one, or changing one), the community's, a new post's, a thread's (starting one from `root`, or changing one), or an agent's (adding one to `channel`, or changing one). */
export type Editing = { what: "channel"; channel?: Channel; category: string | null } | { what: "category"; category?: Category } | { what: "community" } | { what: "post"; channel: Channel } | { what: "thread"; thread: Thread } | { what: "threadNew"; root: Message } | { what: "agent"; agent?: Agent; channel?: string };
export type Deleting =
  | { kind: "channel"; channel: Channel }
  | { kind: "category"; category: Category }
  /** `thread`: the one under it, here and in `post` as it was when the question opened: a post that got an answer since stays. */
  | { kind: "message"; message: Message; thread?: Thread }
  | { kind: "post"; post: Thread }
  | { kind: "member"; member: Member }
  | { kind: "agent"; agent: Agent };

/** A forum's tags as typed: a Chinese, Japanese or Arabic keyboard's comma parts them too. One the forum `has` stays whole, as its posts go by it. */
function tagsIn(typed: string, has: string[] = []): string[] {
  const whole = has.toSorted((a, b) => b.length - a.length).map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  const one = new RegExp(`${whole.length ? `(?<![^,，、､،])\\s*(?:${whole.join("|")})\\s*(?![^,，、､،])|` : ""}[^,，、､،]+`, "g");
  return [...new Set((typed.match(one) ?? []).map((t) => t.trim()).filter(Boolean))];
}

/** What a dialog that changes something takes: `save` says whether it went, and `base` has State's count as the dialog showed it. */
type Saving = { save: (work: Promise<unknown>) => Promise<boolean>; base: { v?: number } };

function ChannelDialog({ editing, categories, send, once, save, base, onClose, onDone }: Saving & { editing: Extract<Editing, { what: "channel" }>; categories: Category[]; send: Send; once: ReturnType<typeof useOnce>; onClose: () => void; onDone: (id: string) => void }) {
  const c = editing.channel;
  const [name, setName] = useState(c?.name ?? "");
  const [topic, setTopic] = useState(c?.topic ?? "");
  const [adminsOnly, setAdminsOnly] = useState(c?.adminsOnly ?? false);
  const [slow, setSlow] = useState(String(c?.slow ?? 0));
  const [picked, setCategory] = useState<string>(editing.category ?? "");
  // One deleted since it was picked gives way to the one the dialog opened with, while that is there, and else to none.
  const category = [picked, editing.category].find((id) => id === "" || categories.some((x) => x.id === id)) ?? "";
  const [forum, setForum] = useState(c?.forum ?? false);
  const [tags, setTags] = useState(c?.tags.join(", ") ?? "");
  const dialog = useRef(crypto.randomUUID()).current;
  const kept = channelName(name);
  const long = [...topic.trim()].length;
  const more = () => ({ topic, adminsOnly, slow: Number(slow), ...(forum ? { tags: tagsIn(tags, c?.tags) } : {}) });
  const submit = () =>
    save(
      (async () => {
        if (!c) return onDone((await once(dialog, (id) => send.channelNew(id, name, category || null, forum, more(), saw()))).id);
        // Only what was changed here: the rest may have been changed by somebody else since the dialog opened.
        const all = { ...more(), topic: topic.trim() };
        const changes = Object.fromEntries(Object.entries(all).filter(([part, value]) => String(value) !== String(c[part as keyof Channel])));
        if (kept !== c.name) changes.name = name;
        if (Object.keys(changes).length) await send.channelEdit(c.id, changes, saw(base.v));
        const from = c.category ?? "";
        if (picked !== from && category !== from) await send.channelMove(c.id, category || null, Number.MAX_SAFE_INTEGER, saw(base.v));
      })(),
    );
  return (
    <FormDialog title={c ? `Edit #${c.name}` : "New channel"} action={c ? "Save" : "Create"} ready={!!kept && long <= LIMITS.topic} onClose={onClose} onSubmit={submit}>
      <label className="panel-named">
        <span>Name</span>
        <span className="field">
          <span className="field-hash" aria-hidden>
            #
          </span>
          <input autoComplete="off" autoFocus placeholder="new-channel" maxLength={LIMITS.name + 8} value={name} onChange={(e) => setName(e.target.value)} />
        </span>
        {name && kept !== name && <small className="quiet">{kept ? `It will be #${kept}.` : "Use letters or digits."}</small>}
      </label>
      <DialogTextField label="Topic" placeholder="What it's for" most={LIMITS.topic} length={long} to={c ? "save it" : "create it"} value={topic} onChange={(e) => setTopic(e.target.value)} />
      {!c && <ChoiceField label="Kind" value={forum ? "forum" : "text"} options={[{ value: "text", label: "Messages" }, { value: "forum", label: "Forum: posts with titles" }]} onChange={(kind) => setForum(kind === "forum")} />}
      {forum && (
        <label className="panel-named">
          <span>Tags</span>
          <span className="field">
            <input autoComplete="off" placeholder="question, bug, idea" value={tags} onChange={(e) => setTags(e.target.value)} />
          </span>
          <small className="quiet">Words to sort its posts by, with commas between them.</small>
        </label>
      )}
      {categories.length > 0 && (
        <ChoiceField label="Category" value={category} options={[{ value: "", label: "No category" }, ...categories.map((x) => ({ value: x.id, label: x.name }))]} onChange={setCategory} />
      )}
      <ChoiceField label="Slow mode" value={slow} options={SLOW.map((s) => ({ value: String(s), label: s === 0 ? "Off" : s < 60 ? `One message every ${s} seconds` : `One message every ${s === 60 ? "minute" : `${s / 60} minutes`}` }))} onChange={setSlow} />
      <label className="panel-switch">
        <span>Only admins post</span>
        <Switch label="Only admins post" on={adminsOnly} onChange={setAdminsOnly} />
      </label>
    </FormDialog>
  );
}

function CategoryDialog({ category, send, once, save, base, onClose }: Saving & { category?: Category; send: Send; once: ReturnType<typeof useOnce>; onClose: () => void }) {
  const [name, setName] = useState(category?.name ?? "");
  const dialog = useRef(crypto.randomUUID()).current;
  const submit = () => {
    // Left as it opened, there is nothing to send: someone else's new name stays.
    if (name.trim() === category?.name) return Promise.resolve(true);
    return save(category ? send.categoryRename(category.id, name, saw(base.v)) : once(dialog, (id) => send.categoryNew(id, name, saw())));
  };
  return (
    <FormDialog title={category ? `Rename ${category.name}` : "New category"} about={category ? undefined : "Categories group channels in the sidebar."} action={category ? "Save" : "Create"} ready={!!name.trim()} onClose={onClose} onSubmit={submit}>
      <label className="panel-named">
        <span>Name</span>
        <span className="field">
          <input autoComplete="off" autoFocus maxLength={LIMITS.categoryName} value={name} onChange={(e) => setName(e.target.value)} />
        </span>
      </label>
    </FormDialog>
  );
}

/** The community's settings: its name, what it is for and, for the owner, who was removed. */
function CommunityDialog({ name: seenName, about: seenAbout, removed, onBack, send, save, base, onClose }: Saving & { name: string; about: string; removed: Record<string, Removed>; onBack: (id: string) => void; send: Send; onClose: () => void }) {
  const [was] = useState({ name: seenName, about: seenAbout });
  const [name, setName] = useState(was.name);
  const [about, setAbout] = useState(was.about);
  return (
    <FormDialog title="Community settings" action="Save" ready={!!name.trim() && [...about].length <= LIMITS.about} onClose={onClose} onSubmit={() => {
      const changes = { ...(name.trim() !== was.name && { name }), ...(about.trim() !== was.about && { about }) };
      return Object.keys(changes).length ? save(send.communityEdit(changes, saw(base.v))) : Promise.resolve(true);
    }}>
      <label className="panel-named">
        <span>Name</span>
        <span className="field">
          <input autoComplete="off" autoFocus maxLength={LIMITS.communityName} value={name} onChange={(e) => setName(e.target.value)} />
        </span>
      </label>
      <label className="panel-named">
        <span>About</span>
        <span className="field">
          <textarea rows={3} placeholder="What this community is for" value={about} onChange={(e) => setAbout(e.target.value)} />
        </span>
        <TooLong length={[...about].length} most={LIMITS.about} to="save it" />
      </label>
      {Object.keys(removed).length > 0 && (
        <section className="panel-named" aria-label="Removed">
          <span>Removed</span>
          <ul className="removed">
            {Object.entries(removed).map(([id, r]) => (
              <li key={id}>
                <span>{r.name ?? id}</span>
                <button type="button" className="tb" data-independent onClick={() => onBack(id)}>
                  Let back in
                </button>
              </li>
            ))}
          </ul>
          <small className="quiet">Someone let back in needs a new invite.</small>
        </section>
      )}
    </FormDialog>
  );
}

const heldKey = (d: Deleting): string => {
  switch (d.kind) {
    case "channel":
      return d.channel.id;
    case "post":
      return d.post.root;
    case "message":
      return d.message.id;
    case "category":
    case "member":
    case "agent":
      return "";
  }
};

export function CommunityDialogs({
  state,
  channel,
  categories,
  ordered,
  sessions,
  mentionable,
  editing,
  deleting,
  base,
  heldBack,
  send,
  once,
  save,
  run,
  problem,
  deletePost,
  onLost,
  onCloseEditing,
  onCloseDeleting,
  onOpenChannel,
  onOpenThread,
}: {
  state: State;
  channel?: Channel;
  categories: Category[];
  ordered: Channel[];
  sessions: Map<string, AgentSession>;
  mentionable: Mentionable[];
  editing?: Editing;
  deleting?: Deleting;
  base: { v?: number };
  heldBack: Set<string>;
  send: Send;
  once: ReturnType<typeof useOnce>;
  save: (work: Promise<unknown>, from?: { v?: number }) => Promise<boolean>;
  run: (work: Promise<unknown>) => Promise<boolean>;
  problem: (e: unknown) => void;
  deletePost: (t: Thread) => boolean | undefined;
  /** What the person wrote has no place any more: what happened, and their words. */
  onLost: (what: string, text: string) => void;
  onCloseEditing: () => void;
  onCloseDeleting: () => void;
  onOpenChannel: (id: string) => void;
  onOpenThread: (id: string) => void;
}) {
  /** What a delete is about to do: its question, its button and what goes. */
  function asks(d: Deleting): { title: string; action: string; about: string; run: () => Promise<unknown> } {
    // Kept while the connection is gone, it arrives late: what others wrote after what this page knew of holds it back then.
    const all = (key: string, ...n: (number | undefined)[]) => sawAll(Math.max(0, ...n.map((x) => x ?? 0)), heldBack.has(key));
    switch (d.kind) {
      case "channel":
        return { title: `Delete #${d.channel.name}?`, action: "Delete", about: d.channel.forum ? "Its posts are gone for everyone, for good." : "Its messages are gone for everyone, for good.", run: () => send.channelDelete(d.channel.id, all(d.channel.id, state.channels.find((c) => c.id === d.channel.id)?.last?.n, ...state.threads.filter((t) => t.channel === d.channel.id).map((t) => t.last?.n))) };
      case "category":
        return { title: `Delete ${d.category.name}?`, action: "Delete", about: "Its channels stay, above every category.", run: () => send.categoryDelete(d.category.id, saw()) };
      case "member":
        return { title: `Remove ${d.member.name ?? d.member.id}?`, action: "Remove", about: "They can't read or write here any more, and an invite link doesn't let them back in. Their messages stay.", run: () => send.kick(d.member.id, saw()) };
      case "agent":
        return { title: `Remove ${d.agent.name}?`, action: "Remove", about: `It can't read or write here any more. Its messages stay.${sessions.get(d.agent.id)?.startedHere ? " Its session ends." : ""}`, run: () => send.agentRemove(d.agent.id) };
      case "post":
      case "message": {
        const from = d.kind === "post" ? d.post : d.thread;
        const root = d.kind === "post" ? d.post.root : d.message.id;
        const about = !from || (!channel?.forum && !from.count) ? "It's gone for everyone." : deletePost(from) ? "The post and its replies are gone for everyone, for good." : "Its words are gone for everyone. The replies stay.";
        return { title: from && channel?.forum && deletePost(from) ? "Delete this post?" : "Delete this message?", action: "Delete", about, run: () => send.delete(root, all(root, from?.last?.n)) };
      }
    }
  }
  const asking = deleting && asks(deleting);
  const remove = (d: Deleting, work: Promise<unknown>) =>
    void work.catch((e: unknown) => {
      if (refusedAs(e) === "changed") heldBack.add(heldKey(d));
      problem(e);
    });

  return (
    <>
      {editing?.what === "channel" && <ChannelDialog editing={editing} categories={categories} onClose={onCloseEditing} onDone={onOpenChannel} send={send} once={once} save={save} base={base} />}
      {editing?.what === "agent" && <AgentDialog agent={editing.agent} channel={editing.channel} channels={ordered} send={send} sessions={sessions} problem={(e) => void save(Promise.reject(e), base)} base={base} onClose={onCloseEditing} />}
      {editing?.what === "category" && <CategoryDialog category={editing.category} onClose={onCloseEditing} send={send} once={once} save={save} base={base} />}
      {editing?.what === "community" && <CommunityDialog name={state.community.name} about={state.community.about} removed={state.removed ?? {}} onBack={(id) => void run(send.unkick(id, saw()))} onClose={onCloseEditing} send={send} save={save} base={base} />}
      {editing?.what === "post" && (
        <PostDialog
          channel={state.channels.find((c) => c.id === editing.channel.id) ?? editing.channel}
          threads={state.threads}
          mentionable={mentionable}
          onClose={onCloseEditing}
          onLost={(text) => onLost("That post may not have gone through.", text)}
          onPost={({ id: as, title, tags, text }, sent) =>
            once(as, (id) => (sentHere(id), send.postNew(id, editing.channel.id, title, tags, text, saw(), sent)), { as }).then(
              ({ id }) => (onOpenThread(id), "posted"),
              (e: unknown) => {
                const again = ["changed", "deleted", "taken"].includes(refusedAs(e) ?? "");
                problem(again ? new Error(`${errorText(e)} Press Post again to make yours a new post.`) : e);
                return again ? "again" : "failed";
              },
            )
          }
        />
      )}
      {editing?.what === "threadNew" && (
        <ThreadDialog
          name="Start a thread"
          action="Start"
          was={suggestedTitle(editing.root)}
          onClose={onCloseEditing}
          onSave={async (title) => {
            try {
              // Someone may have started one from it meanwhile: that one's id comes back.
              onOpenThread((await send.threadNew(crypto.randomUUID(), editing.root.id, title === suggestedTitle(editing.root) ? null : title, saw())).id);
              return true;
            } catch (e) {
              problem(e);
              return false;
            }
          }}
        />
      )}
      {editing?.what === "thread" && (
        <ThreadDialog name={channel?.forum ? "Edit post" : "Rename thread"} action="Save" was={editing.thread.title} wasTags={editing.thread.tags} tags={channel?.forum ? channel.tags : undefined} onClose={onCloseEditing} onSave={(title, tags) => {
          const changes = { ...(title.trim() !== editing.thread.title && { title }), ...(channel?.forum && String(tags) !== String(editing.thread.tags) && { tags }) };
          return Object.keys(changes).length ? save(send.threadEdit(editing.thread.id, changes, saw(base.v))) : Promise.resolve(true);
        }} />
      )}
      <Confirm open={!!deleting} onOpenChange={(open) => !open && onCloseDeleting()} title={asking?.title ?? ""} action={asking?.action ?? "Delete"} onAction={() => void (deleting && asking && remove(deleting, asking.run()))}>
        {asking?.about ?? ""}
      </Confirm>
    </>
  );
}
