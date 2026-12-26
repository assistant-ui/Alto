// Search's dialog, on a phone, where the header's bar has no room for its list (AddressBar.tsx; elsewhere the bar is the
// field, and ⌘K or Ctrl+K goes there), laid out as aiellie.apps' is (apps/apps/src/find.tsx): a field over two parts, at
// the left everything that was found, by kind (apps, drafts in Dev, Alto's places, files on this device or any host),
// at the right the one the pointer or the keyboard is on, larger, with what it is and what Enter does. Found by name
// (alto-ui/find, as the Files app's search), never by what's in a file, and opened as Home and Alto's menus open it.
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { useNavigate } from "react-router";
import { findByName } from "alto-ui/find";
import { commitFirst, composing, escapes } from "alto-ui/keys";
import { AppIcon } from "./AppIcon";
import { Dialog } from "./Dialog";
import { FileGlyph } from "./Glyph";
import { Icon, type IconName } from "./Icon";
import { listApps, onAppsChanged, type AppSummary } from "../lib/apps";
import { useAccount } from "../lib/cloud";
import { mine } from "../lib/brought";
import { useStorePlace } from "../lib/store-role";
import { listDevApps, onDevAppsChanged, promotedApp, type DevAppSummary } from "../lib/dev-store";
import { folderNames, hostLabel, openApp, openHomeFile, unlisted, type HomeFile } from "../lib/files";
import { openAt, type OpenAt } from "../lib/opening";
import { hostsThat, useFiles } from "../lib/use-files";
import { searchName } from "../../former-names";
import { openSettings, type SettingsPane } from "../lib/sandbox";
import { SETTINGS_FINDS } from "../lib/settings-panes";
import { STORE, STORE_PATH } from "../lib/tab-ids";
import { PRODUCT_NAME } from "../name";

const findNote = "find-note m-0 p-2.5 text-(color:--find-ink-2) [&.error]:text-danger";

/** The most it lists: enough to pick from; more of the name finds the rest. */
const SHOWN = 50;

/**
 * Alto's own places: Settings itself (no pane's name says "settings"), its panes and what is in them as its own field
 * finds them (lib/settings-panes.ts), and Dev. What is in a pane is listed only for a name typed, as in Settings.
 */
const PLACES: ({ key: string; name: string; within?: string; meta: string; glyph: IconName } & Where)[] = [
  { key: "settings", name: "Settings", settings: "ai", meta: `${PRODUCT_NAME}'s settings.`, glyph: "settings-01" },
  ...SETTINGS_FINDS.map((f) => ({ key: f.key, name: f.name, within: f.within, settings: f.pane, setting: f.within && f.name, meta: f.within ? `In Settings, under ${f.within}.` : "A part of Settings.", glyph: f.icon })),
  { key: "chat", name: "Chat", path: "/chat", meta: "A conversation with the assistant, which makes apps.", glyph: "message-01" },
];

/** Where a pick goes: a tab (an app's file, or its start page), a page of the shell, or a pane of Settings (with a setting in it in view). */
export type Where = { tab: string | OpenAt } | { path: string } | { settings: SettingsPane; setting?: string };
const tabOf = (tab: string | OpenAt | undefined): Where | undefined => (tab ? { tab } : undefined);

/** Something found: its kind, its name, what it is (for a file, where), what Enter does in a word, and where it goes. */
export type Hit = { key: string; group: string; name: string; /** What a name typed is matched to, when not its name alone. */ finds?: string; ext?: string; within?: string; meta: string; does: string; icon: { name: string; icon?: string; appKey: string } | { file: HomeFile["app"] } | IconName; open: () => Promise<Where | undefined> };

/** An app's picture; for a file the icon of its kind, as the sidebar, Library and Browse draw one (Glyph.tsx); or for one of Alto's places its icon, in the room the picture would take. */
export function HitIcon({ icon, large }: { icon: Hit["icon"]; large?: boolean }) {
  if (typeof icon !== "string") return "file" in icon ? <FileGlyph app={icon.file} size={large ? 56 : 20} /> : <AppIcon {...icon} />;
  return (
    // One of Alto's places: its icon, where an app has its picture; on the card, on a tile.
    <span className="find-glyph grid flex-none place-items-center w-[var(--icon)] h-[var(--icon)] [.find-shown_&]:rounded-[14px] [.find-shown_&]:bg-(color:--find-tile-2)">
      <Icon name={icon} size={large ? 28 : 16} />
    </span>
  );
}

/**
 * Everything a name finds (all there is, for none typed): by kind, in the order the list has them, each kind's best
 * match first. Search's dialog lists it, and so does a new tab's page (start/NewTabPane.tsx), under its own field.
 * With it, what there is to say of the files and apps that couldn't be listed (`missing`), and whether what is found is all
 * there is: files may still be on their way (`waiting`), or not listed (`partly`).
 */
export function useFound(query: string) {
  const signedIn = useAccount().status === "signed-in";
  const storePlace = useStorePlace();
  const [apps, setApps] = useState<AppSummary[] | Error>([]);
  const [drafts, setDrafts] = useState<DevAppSummary[]>([]);
  // Files wait on their hosts, and join the list as they come in.
  const tree = useFiles();
  useEffect(() => {
    let stale = false;
    // Apps are on this device and come first. Read again as they change: a new tab's page stays as long as its tab.
    const readApps = () =>
      void listApps().then(
        (a) => !stale && setApps(mine(a)),
        (e: unknown) => !stale && setApps(e instanceof Error ? e : new Error(String(e))),
      );
    const readDrafts = () => void listDevApps().then((d) => !stale && setDrafts(d), () => {});
    readApps();
    readDrafts();
    const offApps = onAppsChanged(readApps);
    const offDrafts = onDevAppsChanged(readDrafts);
    return () => {
      stale = true;
      offApps();
      offDrafts();
    };
  }, []);

  const loaded = tree && !(tree instanceof Error) ? tree : undefined;
  // Where a file is: its host, then its folders, so two of one name are told apart.
  const place = (f: HomeFile) => [hostLabel(f.host), ...folderNames(loaded?.folders ?? [], f.folder, f.host)].join(" › ");
  const files: Hit[] = (loaded?.files ?? []).map((f) => ({
    key: `file:${f.key}`,
    group: "Files",
    name: f.title,
    ext: f.app.extension,
    meta: `A ${f.draft ? "draft" : "file"} in ${f.app.name}, on ${place(f)}.`,
    does: `Open in ${f.app.name}`,
    icon: { file: f.app },
    open: async () => ({ tab: await openHomeFile(f) }),
  }));
  const typed = query.trim();
  const installed = new Set((apps instanceof Error ? [] : apps).map((a) => a.id));
  const app = { group: "Apps", does: "Open" };
  // By kind, in the order the list has them: files last, as there are the most of them.
  const kinds: Hit[][] = [
    [
      ...(apps instanceof Error ? [] : apps).filter((a) => a.bundleId !== storePlace.did).map((a): Hit => ({ ...app, key: `app:${a.id}`, name: a.name, finds: searchName(a.name, a.bundleId), meta: a.description && a.description !== a.name ? a.description : "An app.", icon: { name: a.name, icon: a.icon, appKey: a.key }, open: async () => tabOf(await openApp(a.id)) })),
      // The store, by the names it had too.
      { ...app, key: "app:store", name: storePlace.name, finds: `${storePlace.name} ${STORE.name} App Store`, meta: "Apps to add to Alto.", icon: storePlace, open: async () => ({ path: STORE_PATH }) },
    ],
    // A dev app put on the home screen is that app there (an App hit), not a draft, as Home and Developer count it.
    drafts.filter((d) => !promotedApp(d, installed)).map((d) => ({ key: `draft:${d.id}`, group: "Drafts", name: d.name, meta: "A draft in Dev.", does: "Open in Dev", icon: { name: d.name, icon: d.icon, appKey: d.id }, open: async () => ({ path: `/dev/${d.id}` }) })),
    PLACES.filter((p) => typed || !p.within).map(({ key, name, within, meta, glyph, ...to }) => ({ key: `place:${key}`, group: "Settings", name, within, meta, does: "Open", icon: glyph, open: async () => to })),
    // Trash is the Alto cloud's: its page (pages/Trash.tsx).
    signedIn ? [{ key: "place:trash", group: "Files", name: "Trash", meta: "What you deleted, kept 30 days.", does: "Open", icon: "delete-02", open: async () => ({ path: "/trash" }) }] : [],
    files,
  ];
  // Each kind keeps its own order (Home's for files: the last opened first) until a name is typed, then its best match
  // is first.
  const found = kinds.flatMap((kind) => (typed ? findByName<Hit>(kind, typed, (h) => h.finds ?? h.name) : kind));
  const missing = [
    apps instanceof Error && `Couldn't list your apps: ${apps.message}`,
    tree instanceof Error ? `Couldn't list your files: ${tree.message}` : unlisted(loaded) && `Some files aren't here: ${unlisted(loaded)}`,
  ].filter((text) => typeof text === "string");
  return { found, typed, missing, waiting: !tree || hostsThat(loaded, "loading").length > 0, partly: !loaded || !!unlisted(loaded) };
}

/** Goes where a pick goes: a pane of Settings, a page of the shell, or a tab. */
export function goTo(to: Where, navigate: ReturnType<typeof useNavigate>) {
  if ("settings" in to) openSettings(to.settings, to.setting);
  else if ("path" in to) navigate(to.path);
  else openAt(typeof to.tab === "string" ? { id: to.tab } : to.tab, navigate);
}

/**
 * What a field that searches does, wherever it is (Search's dialog, the header's bar): what `query` finds, the row that is
 * picked and the keys that move it, and opening one, which ends in `done` with where to go.
 */
export function useSearch(query: string, done: (to: Where) => void) {
  const [picked, setPicked] = useState<string>();
  const [opening, setOpening] = useState<string>();
  const [error, setError] = useState<string>();
  const { found, typed, missing, waiting, partly } = useFound(query);
  const shown = found.slice(0, SHOWN);
  // The pick follows its row as files join the list; the top one until another is picked.
  const pick = Math.max(0, shown.findIndex((h) => h.key === picked));
  const on = shown[pick];

  const open = (h: Hit) => {
    setOpening(h.key);
    setError(undefined);
    h.open().then(
      (to) => {
        // Not opened (openApp's no): the person is still here.
        if (!to) return setOpening(undefined);
        done(to);
      },
      (e: unknown) => {
        setOpening(undefined);
        setError(e instanceof Error ? e.message : String(e));
      },
    );
  };
  const move = (i: number) => {
    setPicked(shown[i]?.key);
    document.getElementById(`quick-open-${i}`)?.scrollIntoView({ block: "nearest" });
  };

  const notes = [
    found.length > SHOWN && `${found.length - SHOWN} more. Type more of the name to find them.`,
    ...missing,
    error,
  ].map((text, i) => text && (
    <p key={i} className={i ? `error [.home-invited_&]:basis-full [.home-invited_&]:mt-0 [.home-invited_&]:mx-3 [.home-invited_&]:mb-2 [.home-invited_&]:text-ui ${findNote}` : findNote} role={i ? "alert" : undefined}>
      {text}
    </p>
  ));

  const onKeyDown = (e: KeyboardEvent) => {
    // While an input method (Japanese, Chinese…) is choosing a word, its keys are its own: Enter takes the word.
    // An Esc that ends what is being composed must not close the dialog the field is in, either.
    if (e.key === "Escape" && !escapes(e)) e.preventDefault();
    if (composing(e) || (e.key === "Enter" && commitFirst(e))) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (shown.length) move((pick + (e.key === "ArrowDown" ? 1 : -1) + shown.length) % shown.length);
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (on && !opening) open(on);
    }
  };
  return { shown, typed, picked, setPicked, pick, on, opening, open, move, onKeyDown, notes, waiting, partly };
}

/** The words where a name finds nothing: none while files are on their way, which may yet have it. */
export function NothingFound({ search: { typed, waiting, partly } }: { search: Pick<ReturnType<typeof useFound>, "typed" | "waiting" | "partly"> }) {
  if (waiting) return null;
  return partly ? <p>Nothing found so far for “{typed}”.</p> : <p>Nothing here is called “{typed}”. Search looks at names, not at what's in files.</p>;
}

/** A row of what was found, under its kind's name where that begins. `lit`: the one Enter opens. */
export function FoundRow({ search, hit: h, i, lit }: { search: ReturnType<typeof useSearch>; hit: Hit; i: number; lit: boolean }) {
  return (
    <li role="presentation">
      {h.group !== search.shown[i - 1]?.group && <p className="find-group pt-2.5 px-2.5 pb-1 text-(color:--find-ink-3) text-caption leading-caption">{h.group}</p>}
      <button
        type="button"
        id={`quick-open-${i}`}
        role="option"
        aria-selected={lit}
        aria-busy={search.opening === h.key}
        tabIndex={-1}
        // A press keeps the caret in the field, so typing goes on.
        onMouseDown={(e) => e.preventDefault()}
        // Moving the pointer picks, so the row it's on is the one Enter opens; a list scrolled under a still one doesn't.
        onPointerMove={() => !lit && search.setPicked(h.key)}
        onClick={() => !search.opening && search.open(h)}
      >
        <HitIcon icon={h.icon} />
        <span>
          {h.name}
          {h.ext && <span className="find-ext text-(color:--find-ink-3)">.{h.ext}</span>}
          {h.within && <span className="find-ext text-(color:--find-ink-3)"> in {h.within}</span>}
        </span>
      </button>
    </li>
  );
}

export function QuickOpen({ onClose }: { onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const navigate = useNavigate();
  const [query, setQuery] = useState("");
  const search = useSearch(query, (to) => {
    dialog.current?.close();
    goTo(to, navigate);
  });
  const { shown, pick, on, notes } = search;

  return (
    // Search (src/components/QuickOpen.tsx, ⌘K), as aiellie.apps' Apps has it (apps/apps/src/app.css .find): a field
    // over two parts, what was found at the left and the one that is looked at at the right. Gray like the glass it
    // stands for, and what is looked at stands on a card a shade apart. Settings (Settings.tsx) is drawn as it is.
    <Dialog ref={dialog} onClose={onClose} dismissOnBackdrop className="find open:flex [&.find]:backdrop:bg-[#0000004d] [--dialog-width:760px] [&.find]:[--bg:light-dark(#e9e7e8,#2b2b2c)] [--find-edge:light-dark(#ebebeb,#ffffff14)] [--find-tile:light-dark(#0000000b,#ffffff12)] [--find-tile-2:light-dark(#00000014,#ffffff1c)] [--find-card:light-dark(#f3f3f3,#353536)] [--find-card-edge:light-dark(#0000000c,#ffffff0f)] [--find-ink-2:light-dark(#666666,#b0b0b0)] [--find-ink-3:#8f8f8f] flex-col h-fit [&.find]:max-h-[min(520px,var(--vv-height,100dvh)_-_112px)] mt-24 mx-auto mb-auto [&.find]:p-0 overflow-hidden [&.find]:[box-shadow:inset_0_0_0_1px_var(--find-edge),0_0_0_0.5px_#0000001a,0_4px_4px_#0000000a,0_8px_12px_#00000003] [&.find]:text-ui [&.find]:leading-ui [&_p]:m-0 [&_kbd]:flex-none [&.find]:[&_kbd]:py-0.5 [&.find]:[&_kbd]:px-1.5 [&_kbd]:rounded-[6px] [&_kbd]:bg-(color:--find-tile-2) [&_kbd]:text-(color:--find-ink-2) [&.find]:[&_kbd]:[font:11px/16px_var(--font-mono)]" aria-label="Search">
      <label className="find-field flex items-center gap-2.5 flex-none h-13 py-0 pr-3.5 pl-4.5 cursor-text [&>svg]:flex-none [&>svg]:text-(color:--find-ink-3) [&>input]:flex-1 [&>input]:min-w-0 [&>input]:p-0 [&>input]:[border:none] [&>input]:rounded-none [&>input]:[background:none] [&>input]:text-inherit [&>input]:[font-family:inherit] [&>input]:[font-weight:inherit] [&>input]:[font-style:inherit] [&.find-field]:[&>input]:text-[length:15px] [&>input]:leading-[20px] [&>input]:[outline:none] [&>input::placeholder]:text-(color:--find-ink-3) [&&.find-field]:pointer-coarse:[&>input]:text-[length:16px] [.settings-search>&]:flex-1 [.settings-search>&]:min-w-0">
        <Icon name="search-01" />
        <input
          type="text"
          role="combobox"
          aria-label="Search"
          aria-autocomplete="list"
          aria-controls="quick-open-list"
          aria-expanded={shown.length > 0}
          aria-activedescendant={on ? `quick-open-${pick}` : undefined}
          placeholder="Search apps, files, drafts and settings"
          autoFocus
          autoComplete="off"
          autoCapitalize="off"
          spellCheck={false}
          enterKeyHint="go"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            search.setPicked(undefined);
          }}
          onKeyDown={search.onKeyDown}
        />
        <kbd>esc</kbd>
      </label>
      {!on ? (
        <div className="find-none min-h-28.5 py-12 px-4 text-(color:--find-ink-2) text-center">
          <NothingFound search={search} />
          {notes}
        </div>
      ) : (
        <div className="find-parts flex min-h-0 h-110">
          <ul id="quick-open-list" className="find-list m-0 pt-0.5 px-1.5 pb-1.5 list-none overflow-y-auto [overscroll-behavior:contain] flex-none w-[44%] min-w-58 [scroll-padding-block:32px_6px] [&_button]:[--icon:20px] [&_button]:flex [&_button]:items-center [&_button]:gap-2.5 [&_button]:w-full [&_button]:h-8.5 [&_button]:py-0 [&_button]:px-2.5 [&_button]:border-none [&_button]:rounded-[10px] [&_button]:[background:none] [&_button]:text-inherit [&_button]:[font-family:inherit] [&_button]:text-[length:inherit] [&_button]:[font-weight:inherit] [&_button]:[font-style:inherit] [&_button]:leading-[inherit] [&_button]:text-start [&_button[aria-selected='true']]:bg-(color:--find-tile-2) [&_button>span:last-child]:min-w-0 [&_button>span:last-child]:overflow-hidden [&_button>span:last-child]:text-ellipsis [&_button>span:last-child]:whitespace-nowrap max-lg:w-full" role="listbox" aria-label="Found">
            {shown.map((h, i) => (
              <FoundRow key={h.key} search={search} hit={h} i={i} lit={h === on} />
            ))}
            <li role="presentation">{notes}</li>
          </ul>
          {/* The one that is looked at: larger, in the middle, and under it what Enter does. */}
          <div className="find-shown flex-1 min-w-0 mt-0 mr-2 mb-2 ml-0.5 rounded-[14px] bg-(color:--find-card) [box-shadow:0_0_0_1px_var(--find-card-edge)] [--icon:56px] flex flex-col [&>div]:grid [&>div]:flex-1 [&>div]:place-content-center [&>div]:justify-items-center [&>div]:gap-1 [&>div]:p-6 [&>div]:text-center [&>div>:first-child]:mb-2.5 [&_b]:text-[length:15px] [&_b]:font-medium [&_b]:leading-[20px] [&>div>p]:max-w-80 [&>div>p]:text-(color:--find-ink-2) [&>div>p]:text-pretty max-lg:hidden" aria-live="polite">
            <div>
              <HitIcon key={on.key} icon={on.icon} large />
              <b>
                {on.name}
                {on.ext && <span className="find-ext text-(color:--find-ink-3)">.{on.ext}</span>}
              </b>
              <p>{on.meta}</p>
            </div>
            <p className="find-does flex items-center gap-2 flex-none h-11 py-0 px-3.5 [box-shadow:inset_0_1px_var(--find-card-edge)] text-(color:--find-ink-2)">
              <kbd>↵</kbd>
              {on.does}
            </p>
          </div>
        </div>
      )}
    </Dialog>
  );
}
