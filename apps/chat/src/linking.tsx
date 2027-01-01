// The "@" of Chat's box: the person's files and apps, by the names Alto gives once they said yes (alto.files.links()), and
// their other conversations here. A pick is a tag in the words, and goes with the message: of a conversation what was said
// in it, as it is then; of a file or an app its name and address, which is all Chat may know. A new tab's field in Alto has
// the same (workers/dashboard/src/shell/tabs/new-tab-links.tsx), by the names Alto has itself: so nothing here calls the SDK.
import type { Linkable } from "@alto-os/sdk";
import { FolderLibraryIcon } from "@hugeicons/core-free-icons";
import { errorText } from "alto-ui/error-text";
import { plainKind } from "alto-ui/file-kinds";
import { findByName } from "alto-ui/find";
import { Icon, type AnyIcon } from "alto-ui/kit/icons";
import { linkIcon, SignMenu, type SignRow } from "alto-ui/kit/sign-menu";
import { byTags, moved, placed, type Edit, type Placed, type Tag, type TagBox } from "alto-ui/kit/tag-field";
import { ownPicture } from "alto-ui/own-picture";
import { useEffect, useState, type CSSProperties } from "react";
import type { Attached, Head, Linked, Message } from "../shared/chat";

const TABS = ["All", "Files", "Apps", "Chats"] as const;
type Tab = (typeof TABS)[number];
const GROUP = { file: "Files", app: "Apps", chat: "Chats" } as const;

/** The most of a conversation that goes along: its end, where it is longer. */
const MAX_TALK = 60_000;
/** The biggest app icon a message keeps. */
const MAX_ICON = 20_000;

/** Something linked in the words, by the name it has there. */
export type Named = Placed & { link: Linked };
/** A row: something to link, or (none) the one that has Alto ask the person. */
export type LinkRow = SignRow & { link?: Linked };

export const iconOf = (link: Linked, name: string): AnyIcon => linkIcon({ kind: link.kind, name, app: { did: "", name: "", ...link.app } });

/** A link as it stands in words: its app's icon, or what it is, and its name in that icon's color. */
export const tagOf = ({ name, link, at }: Named): Tag => {
  const icon = ownPicture(link.icon);
  return { name, at, icon: icon ? <img src={icon} alt="" /> : <Icon name={iconOf(link, name)} size={16} />, color: link.color ?? "var(--blue)" };
};

/** The name a thing gets in `words` as it is linked: its own, the one it has there already, or, where another thing of its name is there, "Untitled (2)", or "report (2).pdf" for a plain file, which is known by its extension. */
export function nameFor(name: string, link: Linked, words: string, named: Named[]): string {
  const there = named.filter((n) => n.at?.length);
  const same = there.find((n) => n.link.kind === link.kind && n.link.to === link.to);
  if (same) return same.name;
  if (!there.some((n) => n.name === name)) return name;
  const end = link.kind === "file" && plainKind(link.app ?? {}, name) ? name.lastIndexOf(".") : name.length;
  const numbered = (i: number) => `${name.slice(0, end)} (${i})${name.slice(end)}`;
  let i = 2;
  while (words.includes(numbered(i))) i++;
  return numbered(i);
}

/** `named` once `edit` put the tag of `one` in the words. */
export function withTag(named: Named[], one: Named, edit: Edit): Named[] {
  const after = moved(named, edit);
  const had = after.find((n) => n.name === one.name)?.at ?? [];
  return [{ ...one, at: [...had, edit.from].sort((a, b) => a - b) }, ...after.filter((n) => n.name !== one.name)];
}

/** What goes with the words of `field`, without the space around them: what has a tag there, never what the words only name. */
export const tagged = (field: TagBox, named: Named[]): Named[] =>
  moved(field.placed(named), { from: 0, to: field.value.length - field.value.trimStart().length, by: 0 }).filter((n) => n.at?.length);

/** Words and what they link to. */
export type Linking = { text: string; links: Named[] };
/**
 * What comes `back` to a box, before what is in it by `now`. What comes back stays as it was, for it may turn out to be
 * sent and is found by its words then: a thing that is in the box by the name of another one there gets one of its own.
 */
export function joined(back: Linking, now: Linking): Linking {
  let all = `${back.text}\n\n${now.text}`;
  const links = placed(back.text, back.links).filter((n) => n.at?.length);
  const own = new Map<Named, Named>();
  let text = back.text && now.text ? `${back.text}\n\n` : back.text;
  for (const part of byTags(now.text, now.links)) {
    if (typeof part === "string") {
      text += part;
      continue;
    }
    if (!own.has(part)) {
      const name = nameFor(part.name, part.link, all, links);
      let one = links.find((n) => n.name === name);
      if (!one) links.push((one = { ...part, name, at: [] }));
      own.set(part, one);
      all += ` ${name}`;
    }
    const one = own.get(part)!;
    one.at!.push(text.length);
    text += one.name;
  }
  return { text, links };
}
/** `linking` without `text`, each time it stands in it as a paragraph or more of its own. Undefined where it doesn't. */
export function without({ text: all, links }: Linking, text: string): Linking | undefined {
  let rest: Linking = { text: `\n\n${all}\n\n`, links: moved(placed(all, links), { from: 0, to: 0, by: 2 }) };
  const cut = (from: number, to: number, by = "") => void (rest = { text: rest.text.slice(0, from) + by + rest.text.slice(to), links: moved(rest.links, { from, to, by: by.length }) });
  let at = rest.text.indexOf(`\n\n${text}\n\n`);
  if (at < 0) return undefined;
  for (; at >= 0; at = rest.text.indexOf(`\n\n${text}\n\n`, at)) cut(at, at + text.length + 4, "\n\n");
  cut(rest.text.trimEnd().length, rest.text.length);
  cut(0, rest.text.length - rest.text.trimStart().length);
  return { ...rest, links: rest.links.filter((n) => n.at?.length) };
}

/** The color an icon is known by: the middle of its strong ones, as "rgb(…)", or "" for one in greys. By the icon. */
const colors = new Map<string, string>();
async function readColor(icon: string) {
  if (colors.has(icon)) return;
  colors.set(icon, "");
  const [img, size] = [new Image(), 24];
  img.src = icon;
  await img.decode();
  const pen = Object.assign(document.createElement("canvas"), { width: size, height: size }).getContext("2d", { willReadFrequently: true })!;
  pen.drawImage(img, 0, 0, size, size);
  const { data } = pen.getImageData(0, 0, size, size);
  const sum = [0, 0, 0, 0];
  for (let i = 0; i < data.length; i += 4) {
    const [r, g, b, a] = data.subarray(i, i + 4) as unknown as [number, number, number, number];
    const strong = a < 128 ? 0 : (Math.max(r, g, b) - Math.min(r, g, b)) / 255;
    if (strong < 0.25) continue;
    [r, g, b, 1].forEach((v, at) => (sum[at]! += v * strong));
  }
  if (sum[3]! > 4) colors.set(icon, `rgb(${sum.slice(0, 3).map((v) => Math.round(v / sum[3]!)).join(" ")})`);
}

const rowOf = (name: string, link: Linked): LinkRow => ({
  kind: link.kind,
  label: name,
  icon: link.icon ? <img src={link.icon} alt="" /> : iconOf(link, name),
  about: link.kind === "file" ? link.app?.name : undefined,
  group: GROUP[link.kind],
  href: link.to,
  link,
});

const linkedOf = ({ kind, url, app: { icon, ...app } }: Linkable): Linked => ({ kind, to: url, app, ...(icon && icon.length < MAX_ICON && { icon, ...(colors.get(icon) && { color: colors.get(icon) }) }) });

/** What the menu offers for what was `typed` after the "@" (undefined: it is closed), by the tab it is on. All has the first few of each. `load`: the names, asking the person for them where that may be (`ask`). `chats`: the conversations, where they aren't among those. */
export function useLinks(typed: string | undefined, load: (ask: boolean) => Promise<Linkable[]>, chats?: Pick<Head, "id" | "title">[]) {
  const [tab, setTab] = useState<Tab>("All");
  /** `ask`: Alto hasn't asked the person yet, and may only once they press for it. */
  const [names, setNames] = useState<{ all?: Linkable[]; chats?: Pick<Head, "id" | "title">[]; ask?: boolean; problem?: string }>();
  const read = (ask: boolean) =>
    void load(ask).then(
      (all) => {
        // A conversation's address ends in its id.
        setNames({ all: all.filter((x) => x.kind !== "chat"), chats: all.flatMap((x) => (x.kind === "chat" ? { id: decodeURIComponent(x.url.slice(x.url.lastIndexOf("/") + 1)), title: x.name } : [])) });
        for (const { app } of all) if (app.icon) readColor(app.icon).catch(() => {});
      },
      (e: unknown) => setNames((was) => ((e as { code?: unknown } | null)?.code === "not-asked" ? { ask: true } : { ...was, problem: errorText(e) })),
    );
  useEffect(() => {
    if (typed === undefined) return;
    setTab("All");
    read(false);
  }, [typed === undefined]);
  const outside = tab === "Files" || tab === "Apps";
  const offers: LinkRow[] = typed === undefined ? [] : [
    ...(["file", "app"] as const).flatMap((kind) => findByName((names?.all ?? []).filter((x) => x.kind === kind), typed, (x) => x.name)).map((x) => rowOf(x.name, linkedOf(x))),
    ...(names?.ask && (!typed || outside) ? [{ kind: "names", label: "Show your files and apps", icon: FolderLibraryIcon, about: "Alto asks once", group: outside ? tab : "Files" }] : []),
    ...findByName(chats ?? names?.chats ?? [], typed, (c) => c.title).map((c) => rowOf(c.title, { kind: "chat", to: c.id })),
  ];
  const few = typed ? 6 : 4;
  const rows = tab === "All" ? offers.filter((o, i) => i - offers.findIndex((x) => x.group === o.group) < few) : offers.filter((o) => o.group === tab);
  const openTab = (to: Tab) => {
    setTab(to);
    if ((to === "Files" || to === "Apps") && !names?.all) read(true);
  };
  return {
    tab,
    openTab,
    next: (by: number) => openTab(TABS[(TABS.indexOf(tab) + by + TABS.length) % TABS.length]!),
    /** What the row that isn't a link does. */
    ask: () => (outside ? read(true) : openTab("Files")),
    rows,
    /** There is something to show. A problem is, too: else the menu wouldn't come and nothing would say why. */
    any: offers.length > 0 || (!typed && !!names),
    waiting: typed !== undefined && !names,
    note: names?.problem && tab !== "Chats" ? names.problem : rows.length ? undefined : outside && !names ? "" : `No ${tab === "All" ? "files, apps or chats" : tab.toLowerCase()} ${typed ? "with that name" : "yet"}`,
  };
}

export const LinkMenu = ({ links, ...rest }: { links: ReturnType<typeof useLinks>; at: number; onAt: (row: number) => void; onPick: (row: LinkRow) => void; style: CSSProperties }) => (
  <SignMenu label="Link a file, an app or a chat" tabs={TABS} tab={links.tab} onTab={links.openTab} note={links.note} rows={links.rows} named={links.tab === "All"} {...rest} />
);

/** A link as it goes with a message. `read`: what was said in a conversation. */
export async function linked({ name, link, at }: Named, read: (chat: string) => Promise<Message[]>): Promise<Attached> {
  if (link.kind !== "chat") return { name, type: "text", link, at, data: `${JSON.stringify({ [link.kind]: name, app: link.app?.name, address: link.to })}\nThe person links to this. You have its name and address and can't look inside: where they ask about what is in it, say in one plain sentence that you can't read it, and never guess from its name. An app you make can link to the address.` };
  const talk = (await read(link.to)).map((m) => (m.from === "person" ? `Person: ${[m.text, ...(m.files ?? []).map((f) => `[Attached: ${f.name}]`)].filter(Boolean).join("\n")}` : `Assistant: ${m.parts.map((p) => (p.type === "text" ? p.text : `[${p.name}]`)).join("\n")}`)).join("\n\n");
  return { name, type: "text", link, at, data: `Another conversation of the person's with you, as it was when they linked it${talk.length > MAX_TALK ? ", its end" : ""}:\n\n${talk.slice(-MAX_TALK)}` };
}
