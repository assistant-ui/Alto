// A new tab's page (NEW_TAB_ID), which the strip's plus opens, over Home's wallpaper: as a browser's new
// tab is, one line to write in, on the kit's Glass, under the assistant's eyes. What the line does is picked
// behind its plus (USES), and that says what the page has: Search finds a name here, in the page, as Search does
// (useFound), over what the person pinned and the files they used
// last (FileCards), or, with Search picked, over their apps and Alto's settings; with Chat picked, what is written is said to Chat, over things to say, with what is linked in the words.
// Picking anything turns this tab into it, in its place, as an app's start page turns into the file picked there
// (StartPane). Customize, in More, also says
// which of its parts the page has.
import { Fragment, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode, type RefObject } from "react";
import { AtIcon, BubbleChatIcon, Search01Icon } from "@hugeicons/core-free-icons";
import { ComposerTools } from "alto-ui/kit/composer-tools";
import type { AnyIcon } from "alto-ui/kit/icons";
import { createPortal } from "react-dom";
import { useNavigate } from "react-router";
import { folderPicture } from "alto-ui/folder";
import { commitFirst, composing, escapes } from "alto-ui/keys";
import { canDictate, listen } from "alto-ui/listen";
import { oneLine } from "alto-ui/one-line";
import { TagField, type TagBox } from "alto-ui/kit/tag-field";
import { AgentDots } from "alto-ui/kit/agent-dots";
import { Glass } from "alto-ui/kit/glass";
import { LazyPart } from "../../components/error-boundary";
import { FileName, extOf, oursOf } from "../../components/file-name";
import { Menu, MenuItem, MenuSeparator } from "../../components/menu";
import { FileCards } from "../../files/browser/file-cards";
import { isIdea, someIdeas } from "../../../../../apps/chat/src/ideas";
import { AppIcon } from "../../components/app-icon";
import { AccountButton } from "../header/header-menus";
import { Icon, IconSwap } from "../../components/icon";
import { NavOpen } from "../sidebar/nav-sidebar";
import { CustomizeSlot, SwitchRow, TellPanePanels } from "../panels/page-panels";
import { Tile, appThing, useApps, type Thing } from "../../components/app-tiles";
import { Tooltip } from "../../components/tooltip";
import { Wallpaper } from "../home/wallpaper";
import { HitIcon, NothingFound, SHOWN, goTo, isOurs, useFound, useSelection, type Hit, type Where } from "../search/results";
import { alone, appPane } from "../../components/looks";
import type { AppSummary } from "../../apps/records/model";
import { pickedApp, useAssistant } from "../../agents/assistant/assistant";
import { tellAssistant } from "../../agents/assistant/told";
import { openMore } from "../panels/more";
import { openHomeFile } from "../../files/opening/open-file";
import { isAppItself } from "../../files/livefile/names";
import { browseAt, openBrowse } from "../../files/browser/open-browse";
import { folderPin, pinnedThings, usePinned } from "../sidebar/pinned";
import { failed, say } from "../panels/say";
import { useNewTabLinks } from "./new-tab-links";
import { NEW_TAB_ID } from "./tab-ids";
import { closeTab, getTabs, setTabInfo } from "./tabs";
import { Loads } from "../../components/skeleton-reveal";
import { useFiles } from "../../files/listing/use-files";
import { useKept } from "../../platform/storage/use-kept";
import { become } from "../../apps/start/become";
import type { HomeFile, HostFolder } from "../../files/listing/entries";

/** The most files used last: two rows of cards on a wide screen. */
const RECENTS = 6;
/** As many things to say. */
const IDEAS = 6;

/** Which parts of the page are there. */
const PARTS = { face: true, pinned: true, recents: true };

/** What the field does with what is written, picked behind the plus. `about`: beside its name there. `hint`: in the empty field. `go`: its button's name. `chat`: it is said to Chat. */
type Use = { name: string; icon: Exclude<AnyIcon, string>; color: string; about: string; hint: string; go: string; chat?: true };
const SEARCH: Use = { name: "Search", icon: Search01Icon, color: "#2f6fe0", about: "Find or open", hint: "Search", go: "Open" };
const CHAT: Use = { name: "Chat", icon: BubbleChatIcon, color: "#7c4dcf", about: "Ask the assistant", hint: "Ask anything", go: "Ask", chat: true };
const USES: Use[] = [SEARCH, CHAT];

/** A round button in the field. */
const inField = "grid place-items-center flex-none size-8 p-0 border-0 rounded-full outline-none";
const quiet = `${inField} bg-transparent text-kit-ink [transition:background-color_80ms_ease-out] [&:is(:hover,:focus-visible,[aria-expanded=true])]:bg-kit-hover active:bg-kit-press`;
/** What is written, in either field. */
const writing = "block flex-1 min-w-0 min-h-8 m-0 py-1 px-1.5 border-0 rounded-none bg-transparent text-ink text-[length:15px] leading-6 [@media(pointer:coarse)]:text-[length:16px] [font-family:inherit] outline-none";

/** A card that is one button: something to say, or a place to go. */
const card =
  "border-0 bg-popover text-ink text-ui leading-ui [font-family:inherit] font-normal text-start outline-none [box-shadow:0_0_0_1px_var(--tile-edge)] [transition:background-color_120ms_ease-out] [&:is(:hover,:focus-visible)]:bg-[color-mix(in_srgb,var(--kit-ink)_4%,var(--popover))]";

/** A part of the page under its name. `more`: a button at the name's end. */
const Section = ({ name, more, children }: { name: string; more?: { label: string; onClick: () => void }; children: ReactNode }) => (
  <section className="@container flex flex-col gap-2 motion-safe:[animation:badge-in_250ms_var(--kit-ease)]" aria-label={name}>
    <div className="flex items-center justify-between px-1 text-ui leading-ui text-kit-ink-2">
      <h2 className="m-0 [font:inherit]">{name}</h2>
      {more && (
        <button type="button" className="relative p-0 border-0 bg-transparent text-inherit [font:inherit] outline-none [transition:color_120ms_ease-out] [&:is(:hover,:focus-visible)]:text-ink after:content-[''] after:absolute after:-inset-x-2 after:-inset-y-3" onClick={more.onClick}>
          {more.label}
        </button>
      )}
    </div>
    {children}
  </section>
);

const tileOf = (h: Hit): Thing => ({ key: h.key, name: h.name, ours: isOurs(h), picture: <HitIcon icon={h.icon} />, open: h.open });

const Tiles = ({ things, onPick }: { things: Thing[]; onPick: (open: Thing["open"]) => void }) => (
  <ul className="list-none m-0 p-0 grid grid-cols-[repeat(auto-fill,minmax(96px,1fr))] gap-1 [--icon:56px]">
    {things.map((t) => (
      <li key={t.key}>
        <Tile thing={t} onPick={() => onPick(t.open)} />
      </li>
    ))}
  </ul>
);

type Part = { label: string; on: boolean; onChange: (on: boolean) => void };

export function NewTabPane({ active, side }: { active: boolean; side?: boolean }) {
  const navigate = useNavigate();
  const tree = useFiles();
  const pins = usePinned();
  const listed = useApps();
  const apps = useMemo<AppSummary[]>(() => listed ?? [], [listed]);
  useEffect(() => setTabInfo(NEW_TAB_ID, { name: "New tab", appKey: NEW_TAB_ID, title: "New tab" }), []);

  const files = useMemo(() => (tree && !(tree instanceof Error) ? tree.files : []), [tree]);

  const folders = tree && !(tree instanceof Error) ? tree.folders : undefined;

  const { pinned, recents } = useMemo(() => {
    const ofFolder = (d: HostFolder): Thing => ({
      key: folderPin(d.host, d.id),
      name: d.name,
      picture: <AppIcon name={d.name} icon={folderPicture(d, undefined, true)} appKey={d.id} />,
      open: async () => {
        const tab = await openBrowse(browseAt(d.host, d.id));
        return tab ? { tab } : undefined;
      },
    });
    const ofFile = (file: HomeFile): Thing => ({ key: file.key, name: file.title, ours: oursOf(file), ext: extOf(file), picture: <AppIcon name={file.app.name} icon={file.app.icon} appKey={file.app.key} />, open: async () => ({ tab: await openHomeFile(file) }) });
    const pinned = pinnedThings(pins, apps, files, folders).map((p) => ("app" in p ? appThing(p.app) : "file" in p ? ofFile(p.file) : ofFolder(p.folder)));
    // The files used last, the latest first, as the sidebar's Recents has them: not one that is
    // an app itself, not a file of it (isAppItself), or its home file, nor one that is pinned, over them.
    const here = files.flatMap((f) => f.liveFile ?? []);
    const recents = files.flatMap((file) => (!file.at || file.home || (file.liveFile && isAppItself(file.app, file.liveFile, here)) || pins.includes(file.key) ? [] : [{ file, used: Math.max(file.at, file.updated ?? 0) }]));
    return { pinned, recents: recents.sort((a, b) => b.used - a.used).slice(0, RECENTS) };
  }, [files, folders, apps, pins]);

  // Something pinned may still come: with what is kept here, and what was opened here, nothing else does.
  const coming = !tree || !listed || (!(tree instanceof Error) && pinned.length < pins.length && [...tree.states.values()].includes("loading"));

  /**
   * This tab becomes what was picked, where it is. A file or an app takes its tab and the URL; a page of the
   * shell is gone to, and this tab is put away; a pane of
   * Settings opens over it, and Customize beside it. Nothing to open (the person said not now) leaves the page.
   */
  const go = (to: Where | undefined) => {
    // Closed while it was looked up: nothing opens in its place.
    if (!to || !getTabs().includes(NEW_TAB_ID)) return;
    if ("customize" in to) return openMore("customize");
    if ("settings" in to) return goTo(to, navigate);
    if ("path" in to) {
      closeTab(NEW_TAB_ID);
      return navigate(to.path);
    }
    become(NEW_TAB_ID, to.tab, navigate);
  };
  const pick = (open: () => Promise<Where | undefined>) => void open().then(go, failed);
  /** Library, at a place of its own. */
  const browse = (at: string) => pick(async () => { const tab = await openBrowse(at); return tab && { tab }; });

  const navOpen = useContext(NavOpen);
  const customize = useContext(CustomizeSlot);
  const tell = useContext(TellPanePanels);
  // It has no panels: not those of the pane that was in front before it.
  useLayoutEffect(() => {
    if (active && !side) tell({ taken: 0, sheet: false });
  }, [tell, active, side]);

  // The page's parts the person has on it. One with nothing to show has no switch: it would change nothing.
  const [shows, setShows] = useKept("alto:new-tab-parts", PARTS);
  const part = (key: keyof typeof PARTS, label: string): Part => ({ label, on: shows[key], onChange: (on) => setShows((was) => ({ ...was, [key]: on })) });
  const parts = [
    part("face", "Alto’s eyes"),
    ...(pinned.length ? [part("pinned", "Pinned")] : []),
    ...(recents.length ? [part("recents", "Recents")] : []),
  ];

  // A name typed: what it finds, the best match of each kind first, and the row the keys are on.
  const field = useRef<HTMLTextAreaElement | TagBox>(null);
  const [query, setQuery] = useState("");
  // What was picked behind the plus: none is Search too, without its badge.
  const [use, setUse] = useState<Use>();
  const plus = useRef<HTMLButtonElement>(null);
  const [picking, setPicking] = useState(false);
  /** The menu was open as the press on the plus began, which closes it by itself: the press's click doesn't open it again. */
  const wasPicking = useRef(false);
  const does = use ?? SEARCH;
  const chat = !!does.chat;
  // Only Chat takes what is said here.
  const other = pickedApp(useAssistant());
  const search = useFound(!chat && query.trim() ? query : undefined, tree);
  const { typed, missing, found } = search;
  const lists = !chat && !!typed;
  // The words searched for now: other ones, or none, since Enter, and the page stays with them. None once it is gone: a new tab opened since has words of its own.
  const now = useRef<string>(undefined);
  useLayoutEffect(() => {
    now.current = chat ? undefined : query;
    return () => void (now.current = undefined);
  }, [query, chat]);
  const { shown: hits, pick: on, setPicked, opening, open, move } = useSelection(lists ? found : [], "new-tab-found", (to) => void (now.current === query && go(to)), failed);
  // Search picked behind the plus has what there is to go to on the page, where the page itself has what was pinned and used.
  const goes = !!use && !chat;
  const of = (group: Hit["group"]) => (goes ? found.filter((h) => h.group === group) : []);
  const openable = of("Apps");
  // Chat is among the apps already.
  const places = of("Settings").filter((h) => h.key !== "place:chat");
  // A few things to say, others each time they are asked for.
  const [turn, setTurn] = useState(0);
  const ideas = useMemo(() => (chat ? someIdeas(IDEAS) : []), [chat, turn]);
  const ready = chat ? !!query.trim() : !!hits[on] && !opening;
  const send = () => {
    if (!ready) return;
    hearing?.drop();
    if (!chat) return void open(hits[on]!);
    const used = links.used();
    tellAssistant({ text: query.trim(), ...(used.length && { links: used }) });
    go({ path: "/chat" });
  };
  /** Not on a touch screen, where that brings the keyboard up. */
  const write = () => matchMedia("(hover: none)").matches || field.current?.focus({ preventScroll: true });
  const links = useNewTabLinks(field as RefObject<TagBox | null>, query, setQuery, !!chat);
  // What is said to Chat has a field of its own, for what is linked in it: it takes the place of the other, with the caret where the words end.
  const was = useRef(chat);
  const [linking, setLinking] = useState(false);
  useEffect(() => {
    if (!was.current === !chat) return;
    was.current = chat;
    write();
    field.current!.setSelectionRange(query.length, query.length);
  }, [chat]);
  useEffect(() => {
    if (!linking || !chat) return;
    setLinking(false);
    links.toggle();
  }, [linking, chat]);
  /** Links are Chat's: it is picked with the first. */
  const link = () => {
    if (!chat) pickUse(CHAT);
    setLinking(true);
  };
  // Dictation: what is said goes after what is in the field, until the person types.
  const [hearing, setHearing] = useState<ReturnType<typeof listen>>();
  useEffect(() => () => hearing?.stop(), [hearing]);
  const speak = () =>
    setHearing(
      listen({
        into: field.current!,
        // A search is one line, whatever was pasted.
        write: (text) => (setQuery(chat ? text : oneLine(text)), setPicked(undefined)),
        ended: (problem) => {
          setHearing(undefined);
          if (problem) say(problem, true);
        },
        refused: async () => "The browser blocked the microphone for Alto. Allow it in the site settings.",
      }),
    );
  const pickUse = (next?: Use) => {
    hearing?.stop();
    setUse(next);
    // What the person wrote goes along; an idea is only for what it was offered for.
    if (isIdea(query.trim())) setQuery("");
    else if (!next?.chat) setQuery(oneLine);
    setPicked(undefined);
    write();
  };
  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    if (links.key(e)) return e.preventDefault();
    // While an input method is choosing a word, its keys are its own, as in Search.
    if (composing(e) || (e.key === "Enter" && commitFirst(e))) return;
    if (!chat && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
      e.preventDefault();
      move(e.key);
    } else if (e.key === "Enter" && !(chat && e.shiftKey)) {
      e.preventDefault();
      send();
    } else if (e.key === "Backspace" && !query && use) {
      e.preventDefault();
      pickUse();
    } else if (escapes(e) && query) {
      e.preventDefault();
      setPicked(undefined);
      setQuery("");
    }
  };
  const hint = hearing ? "Listening" : does.hint;
  // The field has the keys as the tab comes to the front, as a browser's new tab does; not on a touch screen, where that brings the keyboard up.
  useEffect(() => {
    if (active) write();
  }, [active]);

  return (
    // Home's wallpaper is behind it, the shell's own, as behind Home, so it goes on under the header and the
    // panels beside the page. The pane is clear, and reaches up under the header (.app-host), which what is
    // on the page scrolls under. Beside another tab it is over a wallpaper of its own.
    <div className={`${appPane} page-pane [&:not(.side)]:bg-transparent ${active ? " active [.app-host.active_&.app-pane]:visible" : ""}${side ? " side" : ""}`} data-app-id={NEW_TAB_ID} inert={!active}>
      {side && <Wallpaper still={!active} />}
      {coming && <Loads />}
      <div className="absolute inset-0 overflow-y-auto [overscroll-behavior:contain] pt-[var(--header-h)] [scroll-padding-block:calc(var(--header-h)_+_8px)_16px]">
      <div className="w-full max-w-160 my-0 mx-auto pt-[min(14vh,120px)] px-4 pb-[calc(var(--corner-room)_+_var(--safe-bottom))] flex flex-col gap-8" role="region" aria-label="New tab">
        <div className="flex flex-col items-center gap-6">
          {shows.face && <AgentDots pill size={52} label="Alto" looking={!!query} />}
          <div className="relative w-full [--ink-2:var(--kit-ink-2)] [--ink-3:var(--kit-ink-2)] [--blue:var(--kit-blue)]">
            {/* Frosted, as it is written on, and its size changes. */}
            <Glass frosted className="rounded-[22px]! [&>.glass-pane]:bg-[color-mix(in_srgb,var(--kit-surface)_62%,transparent)]!">
              {/* On a phone, words said to Chat have the whole width, over the plus and the badge, as in the kit's Composer. */}
              <div
                className={`flex items-end gap-1 p-1.5 cursor-text ${chat && query ? "max-sm:flex-wrap max-sm:[&>.tag-field]:order-first max-sm:[&>.tag-field]:basis-full" : ""}`}
                onMouseDown={(e) => {
                  if ((e.target as Element).closest("button, textarea, [role=textbox]")) return;
                  e.preventDefault();
                  field.current!.focus();
                }}
              >
                <Tooltip
                  off={picking}
                  trigger={
                    <button
                      ref={plus}
                      type="button"
                      aria-label="What to do"
                      aria-haspopup="menu"
                      aria-expanded={picking}
                      className={`${quiet} aria-expanded:pointer-events-auto [&>svg]:[transition:rotate_250ms_var(--kit-ease)] aria-expanded:[&>svg]:rotate-45 motion-reduce:[&>svg]:[transition:none]`}
                      onPointerDown={() => (wasPicking.current = picking)}
                      onClick={(e) => setPicking(!(e.detail ? wasPicking.current : picking))}
                    >
                      <Icon name="add-01" />
                    </button>
                  }
                >
                  Search, or ask Chat
                </Tooltip>
                {picking && (
                  <Menu label="What to do" width={260} anchor={plus.current} sideOffset={6} onClose={() => setPicking(false)}>
                    {USES.map((u) => (
                      <Fragment key={u.name}>
                        <MenuItem icon={u.icon} checked={u === use} disabled={!!u.chat && !!other} description={u.chat && other ? "Needs Chat as your assistant" : undefined} end={u.chat && other ? undefined : u.about} onClick={() => pickUse(u)}>
                          {u.name}
                        </MenuItem>
                        {u === SEARCH && <MenuSeparator />}
                      </Fragment>
                    ))}
                    <MenuSeparator />
                    <MenuItem icon={AtIcon} end="@" disabled={!!other} description={other ? "Needs Chat as your assistant" : undefined} onClick={link}>
                      Link a file, app or chat
                    </MenuItem>
                  </Menu>
                )}
                {use && (
                  // The field takes the room that is left.
                  <div className="flex-none flex my-0.5">
                    <ComposerTools key={use.name} tools={[{ id: use.name, label: use.name, icon: use.icon, color: use.color }]} onRemove={() => pickUse()} />
                  </div>
                )}
                {chat ? (
                  <TagField
                    box={field as RefObject<TagBox | null>}
                    label={does.name}
                    placeholder={hint}
                    value={query}
                    tags={links.tags}
                    className={`${writing} max-h-51 [scrollbar-width:none] before:whitespace-nowrap max-sm:data-badge:before:text-transparent!`}
                    data-badge=""
                    enterKeyHint="send"
                    onChange={links.typed}
                    onSelect={links.selected}
                    onKeyDown={onKeyDown}
                  />
                ) : (
                  <textarea
                    ref={field as RefObject<HTMLTextAreaElement | null>}
                    rows={1}
                    role="combobox"
                    wrap="off"
                    className={`${writing} h-8 resize-none [scrollbar-width:none] placeholder:text-(color:--kit-ink-2) max-sm:data-badge:placeholder:text-transparent`}
                    aria-label={does.name}
                    aria-autocomplete="list"
                    aria-controls="new-tab-found"
                    aria-expanded={hits.length > 0}
                    aria-activedescendant={hits[on] ? `new-tab-found-${on}` : undefined}
                    data-badge={use && ""}
                    placeholder={hint}
                    autoComplete="off"
                    autoCapitalize="off"
                    spellCheck={false}
                    enterKeyHint="go"
                    value={query}
                    onChange={(e) => {
                      setQuery(oneLine(e.target.value));
                      setPicked(undefined);
                    }}
                    onSelect={(e) => links.selected(e.currentTarget)}
                    onKeyDown={onKeyDown}
                  />
                )}
                <div className="flex flex-none gap-1 ml-auto">
                  {canDictate && (
                    <Tooltip
                      trigger={
                        <button type="button" aria-label={hearing ? "Stop dictation" : "Dictate"} className={`${quiet} ${hearing ? "text-(color:--kit-danger-ink)! [&_path]:fill-current" : ""}`} onMouseDown={(e) => e.preventDefault()} onClick={hearing ? () => hearing.stop() : speak}>
                          <IconSwap name={hearing ? "stop" : "mic-01"} />
                        </button>
                      }
                    >
                      {hearing ? "Stop dictation" : "Dictate"}
                    </Tooltip>
                  )}
                  <Tooltip
                    trigger={
                      <button
                        type="button"
                        aria-label={does.go}
                        aria-disabled={!ready || undefined}
                        className={`${inField} bg-solid text-background [transition:background-color_150ms_ease-in-out] [&:is(:hover,:focus-visible)]:bg-foreground aria-disabled:bg-[light-dark(#a3a3a3,#5a5a5a)]! aria-disabled:text-[light-dark(#ffffff,#b5b5b5)]! aria-disabled:cursor-default`}
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={send}
                      >
                        <Icon name="arrow-up-02" />
                      </button>
                    }
                  >
                    {does.go}
                  </Tooltip>
                </div>
              </div>
            </Glass>
            {links.menu}
          </div>
        </div>
        {/* What is under the line goes alone: the line stays, with what was typed. It is drawn again as that changes. */}
        <LazyPart name="new-tab" title="The list" resetOn={`${use?.name} ${query}`}>
        {lists ? (
          // What the name finds, in the page's place: a row each, its kind at its end; the keys' row is lit.
          hits.length ? (
            <ul id="new-tab-found" className="list-none m-0 p-0 flex flex-col gap-0.5" role="listbox" aria-label="Found">
              {hits.map((h, i) => (
                <li key={h.key} role="presentation">
                  <button
                    type="button"
                    id={`new-tab-found-${i}`}
                    role="option"
                    aria-selected={i === on}
                    aria-busy={opening === h.key}
                    tabIndex={-1}
                    className="w-full h-10 flex items-center gap-2.5 py-0 px-3 border-0 rounded-[10px] bg-transparent text-ink text-ui leading-ui [font-family:inherit] font-normal text-start outline-none [--icon:20px] [&_.icon-tile]:rounded-xs aria-selected:bg-kit-hover"
                    // A press keeps the caret in the field, so typing goes on.
                    onMouseDown={(e) => e.preventDefault()}
                    onPointerMove={() => setPicked(h.key)}
                    onClick={() => void open(h)}
                  >
                    <HitIcon icon={h.icon} />
                    <span className="flex-1 min-w-0 overflow-hidden text-ellipsis whitespace-nowrap">
                      <FileName name={h.name} ext={h.ext} ours={isOurs(h)} />
                      {h.within && <span className="text-(color:--kit-ink-3)"> in {h.within}</span>}
                    </span>
                    <span className="flex-none text-caption leading-caption text-(color:--kit-ink-3)">{h.group}</span>
                  </button>
                </li>
              ))}
              {(found.length > SHOWN || missing.length > 0) && (
                <li role="presentation" className="px-3 pt-2 text-(color:--kit-ink-2) text-ui leading-ui">
                  {found.length > SHOWN && <p className="m-0">{found.length - SHOWN} more. Type more of the name to find them.</p>}
                  {missing.map((text) => <p key={text} className="m-0" role="alert">{text}</p>)}
                </li>
              )}
            </ul>
          ) : (
            <div className={alone}>
              <NothingFound search={search} />
              {missing.map((text) => <p key={text} role="alert">{text}</p>)}
            </div>
          )
        ) : (
          <>
            {openable.length > 0 && (
              <Section name="Apps">
                <Tiles things={openable.map(tileOf)} onPick={pick} />
              </Section>
            )}
            {places.length > 0 && (
              <Section name="Settings">
                <ul className="list-none m-0 p-0 grid grid-cols-2 @min-[480px]:grid-cols-3 gap-2 [--icon:16px]">
                  {places.map((h) => (
                    <li key={h.key} className="min-w-0 grid">
                      <button type="button" className={`${card} min-w-0 h-11 flex items-center gap-2.5 px-3 rounded-[14px]`} onClick={() => pick(h.open)}>
                        <HitIcon icon={h.icon} />
                        <span className="min-w-0 overflow-hidden text-ellipsis whitespace-nowrap"><FileName name={h.name} ours={isOurs(h)} /></span>
                      </button>
                    </li>
                  ))}
                </ul>
              </Section>
            )}
            {/* Out of the way of the person's own words. */}
            {chat && (!query.trim() || isIdea(query.trim())) && (
              <Section name="Things to ask" more={{ label: "Show others", onClick: () => setTurn(turn + 1) }}>
                <ul className="list-none m-0 p-0 grid grid-cols-1 @min-[480px]:grid-cols-3 gap-3">
                  {ideas.map((idea) => (
                    <li key={idea.label} className="min-w-0 grid">
                      <button
                        type="button"
                        aria-pressed={query.trim() === idea.ask}
                        className={`${card} min-w-0 h-auto flex flex-col gap-1 p-3 rounded-[16px] aria-pressed:bg-[color-mix(in_srgb,var(--kit-ink)_7%,var(--popover))]`}
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => {
                          setQuery(idea.ask);
                          write();
                        }}
                      >
                        <span className="text-balance">{idea.label}</span>
                        <span className="line-clamp-2 text-caption leading-caption text-kit-ink-2">{idea.ask}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              </Section>
            )}
            {!chat && !goes && shows.pinned && pinned.length > 0 && (
              <Section name="Pinned">
                <Tiles things={pinned} onPick={pick} />
              </Section>
            )}
            {!chat && !goes && shows.recents && recents.length > 0 && (
              <Section name="Recents" more={{ label: "View all", onClick: () => browse("/?recents") }}>
                <FileCards files={recents} live={active} onOpen={(file) => pick(async () => ({ tab: await openHomeFile(file) }))} />
              </Section>
            )}
          </>
        )}
        </LazyPart>
      </div>
      </div>
      {/* The person, or a guest's Sign in, where the shell's own pages have it. In the page, so a phone's sheet comes over it. */}
      <AccountButton className="absolute z-1 left-4 bottom-[calc(14px_+_var(--safe-bottom))]" away={navOpen} onHome={false} />
      {active &&
        customize &&
        createPortal(
          <section aria-labelledby="new-tab-parts">
            <h3 id="new-tab-parts" className="m-0 text-ui leading-ui font-normal text-kit-ink-2">On this page</h3>
            {parts.map((p) => (
              <SwitchRow key={p.label} {...p} />
            ))}
          </section>,
          customize,
        )}
    </div>
  );
}
