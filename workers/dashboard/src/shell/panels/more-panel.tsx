// More's panel, beside whatever page or app is open, at what was picked in the menu of the top bar's last button: the open tabs, to go to
// and to close; the tools the shown one's file serves agents; Customize, which changes Alto's theme, the background, which is one for them all, the top bar, the sidebar, the panels, what is of glass,
// and what is the page's own; and Settings' panes, which open over the page. It is a sheet on a phone. Its code comes as it first opens.
import { useEffect, useId, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { SidebarItem } from "alto-ui/kit/sidebar";
import { TabName } from "../../components/file-name";
import { onAppsChanged } from "../../apps/records/store";
import { pickedApp, useAssistant } from "../../agents/assistant/assistant";
import { earlierHome, restoreEarlier } from "../home/home-sync";
import { setHomeView, useHomeView } from "../home/home-view";
import { MORE_VIEWS, type MoreView } from "./more";
import type { TabFile } from "../../agents/sessions/file-agents";
import { failed } from "./say";
import { GLASS, THEMES, backgroundMotion, glassParts, onThemeChanged, panelsFloat, setBackgroundMotion, setGlass, setPanelsFloat, setSidebarFloats, setTheme, setTopBarHides, sidebarFloats, theme, topBarHides } from "../theme";
import { useTopBarCanHide } from "../header/top-bar";
import { openSettings } from "../settings/open";
import { SETTINGS_FINDS } from "../settings/panes";
import { TabIcon, useCloseTab } from "../tabs/tab-parts";
import { useTabInfo } from "../tabs/tabs";
import { Backgrounds } from "../home/background-choice";
import { Button, IconButton } from "../../components/button";
import { FileTools } from "./file-tools";
import { Icon } from "../../components/icon";
import { Choice, PanelHead, SwitchRow, panelBody, sectionName } from "./page-panels";
import { UnderPanel, useIsMobile } from "../../components/under-panel";

/** The least and the most a drag of its edge makes it. */
const LIMITS = [272, 480] as const;

/**
 * `tabs`: the open ones. `front`: the one shown, if a tab is, and `toolsOf` its file, if that has tools for agents. `onHome`: Home is the page, so Customize has its choices
 * (`earlier`: at the way back to the earlier Home); another page draws its own in `slot`. `over`: it lies over the page, which has no room to give it.
 */
export function MorePanel({ open, view, sheet, over, width, onWidth, onOpen, onClose, tabs, front, toolsOf, onPick, onHome, earlier, slot }: {
  open: boolean;
  view: MoreView;
  sheet: boolean;
  over: boolean;
  width: number;
  onWidth: (width: number) => void;
  /** A drag shut it, or opened it again. */
  onOpen: (open: boolean) => void;
  /** Its Close, or Escape. */
  onClose: () => void;
  tabs: string[];
  front?: string;
  toolsOf: TabFile | null;
  onPick: (id: string) => void;
  onHome: boolean;
  earlier?: boolean;
  slot: (el: HTMLElement | null) => void;
}) {
  const clear = useSyncExternalStore(onThemeChanged, glassParts).panels;
  const floats = useSyncExternalStore(onThemeChanged, panelsFloat);
  // Opened from the keyboard, or at another view, it has the focus next.
  const body = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (open && document.activeElement?.matches(":focus-visible")) body.current?.focus({ preventScroll: true });
  }, [open, view]);
  const name = MORE_VIEWS.find((v) => v.id === view)!.label;
  return (
    <UnderPanel at="right" clear={clear} sheet={sheet} floating={over && !sheet} flat={!sheet && !over && !floats} label={name} open={open} onOpen={onOpen} width={width} limits={LIMITS} onWidth={onWidth} className={sheet ? "h-[70%] max-h-[70%]!" : ""}>
      <div
        ref={body}
        className="flex-1 min-h-0 flex flex-col outline-none"
        tabIndex={-1}
        onKeyDown={(e) => {
          // A dialog or a menu opened from it has the first Escape.
          if (e.key !== "Escape" || e.defaultPrevented || (e.target as Element).closest("dialog, [popover]")) return;
          e.preventDefault();
          onClose();
        }}
      >
        <PanelHead title={name} onClose={onClose} />
        <div key={view} className={panelBody}>
          {view === "customize" ? (
            <Customize>
              {onHome && <HomeChoices earlier={earlier} />}
              <div ref={slot} className="contents" />
            </Customize>
          ) : view === "settings" ? (
            <SettingsRows />
          ) : view === "tools" ? (
            toolsOf ? <FileTools key={toolsOf.lw} file={toolsOf} /> : <p className="m-0 py-1.5 px-2 text-ui leading-ui text-muted-foreground">This tab has no tools for agents</p>
          ) : (
            <OpenTabs tabs={tabs} front={front} onPick={onPick} />
          )}
        </div>
      </div>
    </UnderPanel>
  );
}

/** Rows as Alto's sidebar has them, in the panel's own scroll. */
const rows = "sidebar block! h-auto! text-ui leading-ui [--icon:16px]";

/** Every open tab by name, to go to or close, then closing many at once. */
function OpenTabs({ tabs, front, onPick }: { tabs: string[]; front?: string; onPick: (id: string) => void }) {
  const closeIt = useCloseTab();
  const others = tabs.filter((id) => id !== front);
  return (
    <>
      {!tabs.length && <p className="m-0 py-1.5 px-2 text-ui leading-ui text-muted-foreground">No tabs open</p>}
      <div className={rows}>
        {tabs.map((id) => (
          <TabRow key={id} id={id} front={id === front} onPick={() => onPick(id)} onClose={() => void closeIt([id])} />
        ))}
      </div>
      <div className="flex gap-2 pt-3 px-2">
        <Button disabled={!others.length} className="secondary bg-kit-hover! disabled:opacity-40" onClick={() => void closeIt(others)}>
          Close others
        </Button>
        <Button disabled={!tabs.length} className="secondary bg-kit-hover! disabled:opacity-40" onClick={() => void closeIt(tabs)}>
          Close all
        </Button>
      </div>
    </>
  );
}

function TabRow({ id, front, onPick, onClose }: { id: string; front: boolean; onPick: () => void; onClose: () => void }) {
  const info = useTabInfo(id);
  const name = info?.name ?? "…";
  return (
    <SidebarItem media={<TabIcon info={info} name={name} id={id} size={16} />} selected={front} onClick={onPick} end={onClose && <IconButton size="sm" className="size-7!" icon="cancel-01" data-many label={`Close ${name}`} onClick={onClose} />}>
      <TabName info={info} />
    </SidebarItem>
  );
}

const SettingsRows = () => (
  <div className={rows}>
    {SETTINGS_FINDS.filter((f) => !f.within).map((f) => (
      <SidebarItem key={f.key} media={<Icon name={f.icon} size={16} />} badge={f.badge} onClick={() => openSettings(f.pane)}>
        {f.name}
      </SidebarItem>
    ))}
  </div>
);

/** What changes the look of Alto, its theme, the background, the top bar, the sidebar and what is of glass, and then the page's own (`children`). */
function Customize({ children }: { children?: ReactNode }) {
  const group = useId();
  const motion = useSyncExternalStore(onThemeChanged, backgroundMotion);
  // An app in Alto's place shows its own icon there, which is not of glass.
  const own = !pickedApp(useAssistant());
  const glassGroup = useId();
  const glass = useSyncExternalStore(onThemeChanged, glassParts);
  const floats = useSyncExternalStore(onThemeChanged, sidebarFloats);
  const canHide = useTopBarCanHide();
  const barHides = useSyncExternalStore(onThemeChanged, topBarHides);
  const cards = useSyncExternalStore(onThemeChanged, panelsFloat);
  const phone = useIsMobile();
  const shown = useSyncExternalStore(onThemeChanged, theme);
  return (
    <div className="px-2 pt-1 flex flex-col gap-6">
      <Choice label="Theme" value={shown} options={THEMES} onChange={setTheme} />
      <section className="flex flex-col gap-2" aria-labelledby={group}>
        <h3 id={group} className={sectionName}>Background, on Home and new tabs</h3>
        <Backgrounds labelledBy={group} />
        <SwitchRow label="Motion" on={motion} onChange={setBackgroundMotion} />
      </section>
      {canHide && (
        <div className="flex flex-col gap-2">
          <Choice
            label="Top bar"
            value={barHides ? "hidden" : "shown"}
            options={[
              { value: "shown", label: "Shown" },
              { value: "hidden", label: "Hidden" },
            ]}
            onChange={(to) => setTopBarHides(to === "hidden")}
          />
          {barHides && <p className="m-0 text-kit-ink-2 text-ui leading-ui">Point at the top of the window to see it</p>}
        </div>
      )}
      {/* A phone has a menu for a sidebar. */}
      {!phone && (
        <Choice
          label="Sidebar"
          value={floats ? "floating" : "flat"}
          options={[
            { value: "flat", label: "Flat" },
            { value: "floating", label: "Floating" },
          ]}
          onChange={(to) => setSidebarFloats(to === "floating")}
        />
      )}
      {!phone && (
        <Choice
          label="Panels"
          value={cards ? "floating" : "flat"}
          options={[
            { value: "flat", label: "Flat" },
            { value: "floating", label: "Floating" },
          ]}
          onChange={(to) => setPanelsFloat(to === "floating")}
        />
      )}
      <section aria-labelledby={glassGroup}>
        <h3 id={glassGroup} className={sectionName}>Glass</h3>
        {GLASS.filter((part) => !(phone && part.value === "sidebar") && (own || part.value !== "ask")).map((part) => (
          <SwitchRow key={part.value} label={part.label} on={glass[part.value]} onChange={(on) => setGlass(part.value, on)} />
        ))}
      </section>
      {children}
    </div>
  );
}

/** How Home shows its apps, for Customize: as icons or a list, their order, and their size, which a phone's icons don't have. */
function HomeChoices({ earlier: wanted }: { earlier?: boolean }) {
  const phone = useIsMobile();
  const view = useHomeView();
  // This device's Home from before it was joined with the person's others, for a while.
  const [earlier, setEarlier] = useState(false);
  useEffect(() => {
    const read = () => void earlierHome().then((e) => setEarlier(!!e), () => {});
    read();
    return onAppsChanged(read);
  }, []);
  const back = useRef<HTMLButtonElement>(null);
  // The two Homes trade places at each press, so a double click, or Enter held down, would undo the first.
  const pressed = useRef(-Infinity);
  const goBack = (at: number) => {
    const again = at - pressed.current < 1000;
    pressed.current = at;
    if (!again) void restoreEarlier().catch(failed);
  };
  useEffect(() => {
    if (wanted) back.current?.focus();
  }, [wanted, earlier]);
  return (
    <>
      <Choice
        label="Show apps as"
        value={view.show}
        options={[
          { value: "grid", label: "Icons", icon: "grid-view" },
          { value: "list", label: "List", icon: "left-to-right-list-bullet" },
        ]}
        onChange={(show) => setHomeView({ show })}
      />
      <Choice
        label="Sort by"
        value={view.sort}
        options={[
          { value: "manual", label: "Your order" },
          { value: "name", label: "Name" },
        ]}
        onChange={(sort) => setHomeView({ sort })}
      />
      {!(phone && view.show === "grid") && (
        <Choice
          label="Icon size"
          value={view.size}
          options={[
            { value: "small", label: "Small" },
            { value: "medium", label: "Medium" },
            { value: "large", label: "Large" },
          ]}
          onChange={(size) => setHomeView({ size })}
        />
      )}
      {earlier && (
        <Button ref={back} outlined onClick={(e) => goBack(e.timeStamp)}>
          Use earlier Home on all devices
        </Button>
      )}
    </>
  );
}
