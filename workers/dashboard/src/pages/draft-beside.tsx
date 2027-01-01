// The app Chat is making, beside the conversation it is made in (draftBeside): the app running in the kit's
// WebPreview, whose plus opens its code or its logs in a tab beside it. On a wide screen it has the right half at first, and
// a drag of its edge sizes it, as the arrow keys do. A narrower one has room for one of them: the conversation, until its
// card there is pressed. The app runs on either way, since the assistant reads what it logs.
import { Add01Icon, Cancel01Icon, LeftToRightListBulletIcon, MoreHorizontalIcon, SourceCodeIcon } from "@hugeicons/core-free-icons";
import { IconButton } from "alto-ui/kit";
import { CodeOf, type Reading } from "alto-ui/kit/sandbox";
import { WebPreview } from "alto-ui/kit/web-preview";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useNavigate } from "react-router";
import { Menu, MenuItem } from "../components/menu";
import { devLook, panelHandle } from "../components/looks";
import { devIcon, type DevApp } from "../developer/dev-store";
import { say } from "../shell/panels/say";
import { useKept } from "../platform/storage/use-kept";
import { useSizing } from "../components/under-panel";
import { closeSide } from "../shell/windows/windows";
import { DevLogs, DevPreview, useDevApp, useDraftMenu, useLogs } from "../developer/workspace/dev-workspace";

/** The least room in px that a drag leaves either of the two, where there is as much. */
const LEAST = 320;

/** `tab`: the assistant's, whose pane gives it room. `open`: on a narrow screen, whether it is over the conversation. */
export function DraftBeside({ id, tab, wide, open, onHide }: { id: string; tab: string; wide: boolean; open: boolean; onHide: () => void }) {
  const [app] = useDevApp(id);
  const navigate = useNavigate();
  /** Its part of the width the two have, as it was left on this device. */
  const [share, setShare] = useKept("alto:draft-beside", 0.5);
  const [sizing, setSizing] = useState(false);
  useSizing(sizing ? "drag" : undefined);
  const box = useRef<HTMLDivElement>(null);
  /** Sizes it to what `to` makes of the width the two have. */
  const size = (to: (both: DOMRect) => number) => {
    const both = box.current!.parentElement!.getBoundingClientRect();
    const least = Math.min(LEAST / both.width, 0.5);
    setShare(Math.min(1 - least, Math.max(least, to(both))));
  };
  const menu = useDraftMenu({ app: app ?? undefined, onStatus: say, onGone: closeSide });
  // Deleted, here or elsewhere, or a link to one made in another browser.
  useEffect(() => {
    if (app === null) closeSide();
  }, [app]);
  if (!app) return null;

  const least = `min(${LEAST}px, 50%)`;
  const width = `clamp(${least}, ${share * 100}%, 100% - ${least})`;
  const hidden = !wide && !open;
  return (
    <div
      ref={box}
      style={wide ? { width } : undefined}
      className={`draft-beside tw absolute inset-y-0 right-0 z-1 bg-background text-ui leading-ui [&_:focus]:outline-none! group-data-all-tabs/main:hidden! ${wide ? "" : "left-0"} ${hidden ? "invisible" : ""}`}
      role="region"
      aria-label={app.name}
      inert={hidden}
    >
      {wide && <style>{`.app-host .app-pane[data-app-id="${CSS.escape(tab)}"]{right:${width}}`}</style>}
      {/* While it is dragged no app's frame takes the pointer (useSizing). */}
      {wide && (
        <div
          className={`${panelHandle} [&.panel-handle]:absolute hover:before:opacity-100 inset-y-0 left-0 cursor-col-resize touch-none`}
          role="separator"
          tabIndex={0}
          aria-orientation="vertical"
          aria-label={`Width of ${app.name}`}
          aria-valuenow={Math.round(share * 100)}
          data-separator={sizing ? "active" : undefined}
          data-sizing={sizing ? "drag" : undefined}
          // A drag of it selects no words on its way.
          onMouseDown={(e) => e.preventDefault()}
          onPointerDown={(e) => {
            if (e.button !== 0) return;
            e.currentTarget.setPointerCapture(e.pointerId);
            setSizing(true);
          }}
          onPointerMove={(e) => sizing && size((both) => (both.right - e.clientX) / both.width)}
          onPointerUp={() => setSizing(false)}
          onPointerCancel={() => setSizing(false)}
          onKeyDown={(e) => {
            if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
            e.preventDefault();
            size((both) => share + (e.key === "ArrowLeft" ? 16 : -16) / both.width);
          }}
        />
      )}
      <Browser
        app={app}
        end={
          <>
            <IconButton icon={MoreHorizontalIcon} label={`More for ${app.name}`} aria-haspopup="menu" aria-expanded={menu.isOpen} onClick={(e) => menu.toggle(e.currentTarget)} />
            <IconButton icon={Cancel01Icon} label="Close" onClick={wide ? closeSide : onHide} />
          </>
        }
      />
      {menu.element(<MenuItem icon="arrow-up-right-01" onClick={() => navigate(`/dev/${id}`)}>Open in Dev</MenuItem>)}
    </div>
  );
}

/** What the plus opens beside the app, a tab each. */
const MORE = { code: { label: "Code", icon: SourceCodeIcon }, logs: { label: "Logs", icon: LeftToRightListBulletIcon } } as const;
type More = keyof typeof MORE;
type Tab = More | "app";

/** The app in the kit's small browser. Where it was is kept here: its frame's own history is the shell's (onLocation). */
function Browser({ app, end }: { app: DevApp; end: ReactNode }) {
  /** The tabs beside it, as they were left on this device, for the draft that was looked at last. */
  const [kept, setKept] = useKept("alto:draft-tabs", { id: "", open: [] as More[], tab: "app" as Tab });
  const { open, tab } = kept.id === app.id ? kept : { open: [] as More[], tab: "app" as Tab };
  const show = (tab: Tab, tabs = open) => setKept({ id: app.id, open: tabs, tab });
  const [adding, setAdding] = useState<HTMLElement | null>(null);
  const [reading, setReading] = useState<Reading>({});
  const logs = useLogs(app.id);
  const [been, setBeen] = useState({ paths: ["/"], at: 0 });
  const [start, setStart] = useState({ restart: 0, path: "/" });
  const path = been.paths[been.at]!;
  /** What stands for a host in its address: it has none of its own while it is a draft. */
  const host = app.name.trim().toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "-");
  const icon = devIcon(app.files);
  const run = (path: string) => setStart(({ restart }) => ({ restart: restart + 1, path }));
  /** The page it says it is on: the one it is on already, one step away, or a new one. */
  const on = (path: string) =>
    setBeen((was) => {
      if (was.paths[was.at] === path) return was;
      for (const at of [was.at - 1, was.at + 1]) if (was.paths[at] === path) return { ...was, at };
      return { paths: [...was.paths.slice(0, was.at + 1), path], at: was.at + 1 };
    });
  const step = (by: number) => {
    const at = been.at + by;
    if (at < 0 || at >= been.paths.length) return undefined;
    return () => {
      setBeen({ ...been, at });
      run(been.paths[at]!);
    };
  };
  return (
    <WebPreview
      tabs={[{ id: "app", label: app.name, media: icon && <img src={icon} alt="" className="w-4 h-4 rounded-[4px]" />, fixed: true }, ...open.map((id) => ({ id, ...MORE[id] }))]}
      tab={tab}
      onTab={(id) => show(id as Tab)}
      onCloseTab={(id) => show(id === tab ? "app" : tab, open.filter((o) => o !== id))}
      add={<IconButton icon={Add01Icon} label="Open code or logs" aria-haspopup="menu" aria-expanded={!!adding} onClick={(e) => setAdding(adding ? null : e.currentTarget)} />}
      end={end}
      address={tab !== "app" ? undefined : path === "/" ? host : host + path}
      onGo={(to) => {
        const typed = to.startsWith(host) ? to.slice(host.length) : to;
        const next = typed.startsWith("/") ? typed : `/${typed}`;
        on(next);
        run(next);
      }}
      onBack={step(-1)}
      onForward={step(1)}
      onReload={() => run(path)}
    >
      {/* It runs on under a tab over it. */}
      <div className="absolute inset-0 flex" inert={tab !== "app"}>
        <DevPreview app={app} restart={start.restart} at={start.path} onPath={on} />
      </div>
      {tab === "code" && <div className="absolute inset-0 z-1 bg-kit-surface"><CodeOf named files={Object.entries(app.files).map(([path, text]) => ({ path: path.replace(/^\//, ""), text }))} at={reading} onAt={setReading} /></div>}
      {tab === "logs" && <div className={`${devLook} absolute inset-0 z-1 flex flex-col bg-kit-surface`}><DevLogs logs={logs} /></div>}
      {adding && (
        <Menu label="Open" anchor={adding} align="start" onClose={() => setAdding(null)}>
          <MenuItem icon="source-code" onClick={() => show("code", open.includes("code") ? open : [...open, "code"])}>Code</MenuItem>
          <MenuItem icon="left-to-right-list-bullet" onClick={() => show("logs", open.includes("logs") ? open : [...open, "logs"])}>Logs</MenuItem>
        </Menu>
      )}
    </WebPreview>
  );
}
