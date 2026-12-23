// Home's app grid, the App Store's list (src/store) and Home's sheets. Shared dialogs live in Dialog.tsx.
import { useRef, useState } from "react";
import { folderPicture, type FolderLook } from "alto-ui/folder";
import { IconButton, ghostButton } from "./Button";
import { Dialog, dialogActions } from "./Dialog";
import { AltoFace } from "./AltoFace";
import { AppIcon } from "./AppIcon";
import { Icon } from "./Icon";
import { Skeleton } from "./SkeletonReveal";
import { Tooltip } from "./Tooltip";
import { WIDGET_SLOT } from "./FileWidgets";
import type { HomeDrag } from "./useHomeDrag";
import { chooses } from "alto-ui/marquee";
import { appFieldError, appGrid, homeGridCells, iconTile, sheetLook } from "./looks";




const appRowDesc = "app-row-desc [.home-column_&]:text-[length:12px] [.home-column_&]:leading-[16px] overflow-hidden text-ellipsis whitespace-nowrap text-ui leading-ui text-muted-foreground";

const appRowText = "app-row-text flex-1 min-w-0 flex flex-col";

const appRow = "app-row [.home-column_&]:gap-0 [.home-column_&]:min-h-0 [.home-column_&]:py-0 [.home-column_&]:pr-1.5 [.home-column_&]:pl-0 [.home-column_&]:border-none [.home-column_&]:rounded-[10px] [.home-column_&:is(:hover,_:focus-within)]:bg-kit-hover min-h-0 border border-[color-mix(in_srgb,var(--fg)_7%,transparent)] rounded-lg gap-3 pr-3 [transition:background-color_80ms_ease-out] [.app-list>&:not(:has(>_.app-row-open))]:py-2.5 [.app-list>&:not(:has(>_.app-row-open))]:pr-3 [.app-list>&:not(:has(>_.app-row-open))]:pl-2.5 [.app-list>&:has(>_.app-row-open:hover)]:bg-muted flex items-center min-w-0";

const appList = "app-list [.home-column_&]:grid-cols-[1fr] [.home-column_&]:gap-0.5 [.home-column_&]:m-0 [.home-column_&]:p-1.5 [.home-column_&]:rounded-[16px] [.home-column_&]:bg-popover [.home-column_&]:shadow-menu [.home-column_&:empty]:hidden list-none mt-4 mx-0 mb-0 p-0 grid grid-cols-[repeat(auto-fill,minmax(min(100%,280px),1fr))] gap-2";

const widgetSays = "widget-says place-self-center text-muted-foreground text-[length:12px] leading-[16px]";

const appLabel = "app-label max-w-full overflow-hidden text-ellipsis whitespace-nowrap text-caption leading-caption [&>.skeleton]:my-[3px] [&>.skeleton]:mx-auto [.home-grid_&]:max-w-full [.home-grid_&]:text-[length:13px] [.home-grid_&]:font-normal [.home-grid_&]:leading-[18px] [.home-grid_.app-widget_&]:justify-self-center";

const widgetCard = "widget-card overflow-hidden rounded-[22px] bg-popover grid min-h-0 shadow-menu text-left [&>.skeleton]:block";



/** An app's cell: its icon over its name; picked, it takes the blue of what is selected. */
const appIcon = "app-icon [.home-grid>li.is-selected_&]:bg-[color-mix(in_srgb,var(--kit-blue)_14%,transparent)] [.home-grid>li.is-selected_&]:[box-shadow:inset_0_0_0_1px_color-mix(in_srgb,var(--kit-blue)_30%,transparent)] [.dock>li.is-selected_&]:relative [.dock>li.is-selected_&::after]:content-[''] [.dock>li.is-selected_&::after]:absolute [.dock>li.is-selected_&::after]:-inset-[1px] [.dock>li.is-selected_&::after]:rounded-[23%] [.dock>li.is-selected_&::after]:bg-[color-mix(in_srgb,var(--kit-blue)_14%,transparent)] [.dock>li.is-selected_&::after]:[box-shadow:inset_0_0_0_2px_var(--kit-blue)] [.dock>li.is-selected_&::after]:pointer-events-none [.dock>li.is-selected_&::after]:[scale:var(--grow)] [.dock>li.is-selected_&::after]:[translate:var(--shift)_0] [.dock>li.is-selected_&::after]:[transform-origin:50%_100%] [.dock>li.is-selected_&::after]:[transition:scale_140ms_cubic-bezier(0.22,1,0.36,1),translate_140ms_cubic-bezier(0.22,1,0.36,1)] [.dock_&]:w-full [.dock_button&]:gap-0 [.dock_button&]:p-0 flex flex-col items-center gap-2 p-1 rounded-md text-foreground no-underline outline-none [-webkit-touch-callout:none] select-none [-webkit-tap-highlight-color:transparent] [&_.icon-tile]:[transition:transform_0.16s_ease,filter_0.16s_ease,box-shadow_0.16s_ease] [&:hover_.icon-tile]:[filter:brightness(1.04)] [&:active_.icon-tile]:[transform:scale(0.96)] [&:focus-visible_.icon-tile]:[box-shadow:0_0_0_2px_var(--bg),0_0_0_4px_var(--muted)] h-auto w-full border-none [background:none] [font-family:inherit] text-[length:inherit] [font-style:inherit] leading-[inherit] font-normal cursor-pointer [.home-grid_&]:relative [.home-grid_&]:grid [.home-grid_&]:justify-items-center [.home-grid_&]:[align-content:start] [.home-grid_&]:gap-2.5 [.home-grid_&]:h-full [.home-grid_&]:pt-4 [.home-grid_&]:px-2 [.home-grid_&]:pb-3 [.home-grid_&]:rounded-[16px] [&&.app-icon]:[.home-grid_&]:[transition:background-color_80ms_ease-out] [.home-grid_&:is(:hover,_:focus-visible)]:bg-kit-hover [&&.app-icon]:[.home-grid_&:active]:bg-kit-press max-sm:[.home-grid_&]:px-0";

/** One app on Home: its icon and name, opened by a click; its menu by a right-click or a long press. */
export interface AppsItem {
  key: string;
  /** One of the person's apps: its id, which a shell icon's key isn't ("files" is the Files app's). */
  appId?: string;
  name: string;
  icon?: string;
  appKey: string;
  /** Its state in a word, as a badge on its icon and before its line in the list: "Opening…". */
  status?: string;
  /** A store app: in your apps already (a check) or not yet (a plus). */
  added?: boolean;
  /** The App Store's own entry while its icon is on Home: there is nothing to add or open, so its button only says so. */
  onHome?: boolean;
  /** "Update available", with a badge. */
  update?: string;
  /** Picked on Home (a drag over the ground): ringed. */
  selected?: boolean;
  /** Home's apps: a press with Shift or ⌘ takes it in among the picked ones, or lets it go (alto-ui/marquee), and opens nothing. */
  choose?: () => void;
  /** Open in a tab: a dot under it in the dock. */
  running?: boolean;
  /** One line under the name, in the App Store's list (AppList). */
  description?: string;
  open: () => void;
  /** In the App Store's list: a press on the card shows the app's details, and its button opens it. */
  details?: () => void;
  /** A press that may become a click: starts what opening takes (src/lib/opening.ts). */
  press?: () => void;
  /** The press ended without a click. */
  unpress?: () => void;
  /** Mouse hover intent over the tile. */
  hover?: () => void;
  /** Mouse left the tile without pressing. */
  unhover?: () => void;
  /** The app's menu at (x, y). */
  menu?: (x: number, y: number) => void;
  /** A folder on Home, by how it looks: its picture is a folder, where an app's is its icon. */
  folder?: FolderLook;
  /** A file on Home: its picture is its app's icon, small on a sheet, so it isn't taken for the app. */
  file?: true;
  /** Ask Alto, at the dock's end: its picture is Alto's face. */
  face?: true;
  /**
   * A file or a folder shown as a widget (lib/apps.ts HomePin), as a phone's home screen has one: in Home's grid, a
   * card over several cells (`size`) with its name under it. A file's card is the file itself: its frame is laid over
   * the card (components/FileWidgets.tsx finds it by its key), and until that shows the card is its skeleton, or says
   * it can't be shown (`state`). A folder's card lists what it holds (`rows`, the first few). The dock and the list
   * show it as any icon.
   */
  widget?: { size: "small" | "medium" | "large"; state?: "shown" | "failed"; rows?: Pick<AppsItem, "key" | "name" | "icon" | "appKey" | "folder" | "file">[] };
}

/** An item's picture: its app's icon; a folder's; or for a file, its app's icon on a sheet. */
function Tile({ a }: { a: Pick<AppsItem, "name" | "icon" | "appKey" | "folder" | "file" | "face"> }) {
  if (a.face)
    return (
      <span className={`${iconTile} face-tile [&>svg]:block [&>svg]:w-[78%] [&>svg]:h-[78%]`} aria-hidden>
        <AltoFace size={52} />
      </span>
    );
  // A folder on Home (lib/apps.ts HomePin): the picture Browse has of one.
  if (a.folder) return <AppIcon name={a.name} icon={folderPicture(a.folder)} appKey={a.appKey} />;
  const icon = <AppIcon name={a.name} icon={a.icon} appKey={a.appKey} />;
  return a.file ? (
    // A file on Home: its app's icon, small on a sheet, so it isn't taken for the app beside it.
    <span className={`${iconTile} file-tile [--sheet:var(--icon,72px)] bg-popover [box-shadow:inset_0_0_0_1px_var(--tile-edge)] [&>.icon-tile]:[--icon:calc(var(--sheet)_*_0.56)] [.dock_li_&>.icon-tile]:w-[56%] [.dock_li_&>.icon-tile]:[scale:none] [.dock_li_&>.icon-tile]:[translate:none]`} aria-hidden>
      {icon}
    </span>
  ) : (
    icon
  );
}

/** What a screen reader hears after an app's name: its waiting update, or whether a store app is in your apps. */
const note = (a: AppsItem) => (a.update ? "Update available" : a.added === undefined ? undefined : a.added ? "Added" : "Not added");

/** A store app's mark: a check once it is in your apps, a plus until then. */
function AddedMark({ added, size }: { added?: boolean; size: number }) {
  if (added === undefined) return null;
  return (
    // A store app's mark: a check once it is in your apps, a plus until then. At the end of its list row; on its
    // icon's corner in a grid.
    <span className="added-mark flex-none inline-flex items-center justify-center w-7 h-7 text-muted-foreground [.home-grid_&]:absolute [.home-grid_&]:top-3 [.home-grid_&]:left-[calc(50%_+_var(--icon)_/_2_-_12px)] [.home-grid_&]:w-4.5 [.home-grid_&]:h-4.5 [.home-grid_&]:rounded-[50%] [.home-grid_&]:bg-background [.home-grid_&]:[box-shadow:0_0_0_1px_var(--tile-edge)] [.home-grid_&]:text-foreground" aria-hidden>
      <Icon name={added ? "tick-02" : "add-01"} size={size} />
    </span>
  );
}

/**
 * A long press on a phone opens a menu, like a right-click: a touch held 500 ms without moving calls `open`, and the
 * click that ends it opens nothing (`swallowClick`, true once).
 */
export function useLongPress() {
  const pressed = useRef(false);
  const timer = useRef<number | undefined>(undefined);
  return {
    swallowClick() {
      const was = pressed.current;
      pressed.current = false;
      return was;
    },
    handlers(open?: (x: number, y: number) => void) {
      const stop = () => window.clearTimeout(timer.current);
      return {
        onPointerDown: (e: React.PointerEvent) => {
          pressed.current = false;
          if (e.pointerType !== "touch" || !open) return;
          const { clientX: x, clientY: y } = e;
          stop();
          timer.current = window.setTimeout(() => {
            pressed.current = true;
            open(x, y);
          }, 500);
        },
        onPointerUp: stop,
        onPointerCancel: stop,
        onPointerMove: (e: React.PointerEvent) => {
          if (e.pointerType === "touch" && (Math.abs(e.movementX) > 4 || Math.abs(e.movementY) > 4)) stop();
        },
      };
    },
  };
}

/**
 * Home's apps, and its dock (`label` "Dock"). Opening an app goes into it, or to its start page for a file-based
 * app (src/lib/files.ts, openApp). With `drag` (useHomeDrag), a drag moves an icon, and a touch held still opens
 * its menu through it (its onLift) in place of the long press here. `listRef`: the list, which the drag measures.
 * `end`: icons that stay at the list's end, past a line (the dock's Ask Alto): no drag takes them, or lands after them.
 * `skeleton`: the same grid as its skeleton, each icon, widget card and name a placeholder where it is, while the page
 * loads again (pages/Dashboard.tsx): nothing in it can be pressed.
 */
export function AppGrid({ items, end = [], className = "", label = "Apps", drag: listDrag, listRef, skeleton }: {
  items: AppsItem[];
  end?: AppsItem[];
  className?: string;
  label?: string;
  drag?: HomeDrag;
  listRef?: React.Ref<HTMLUListElement>;
  skeleton?: boolean;
}) {
  const longPress = useLongPress();
  // In the dock, an icon's name is its Tooltip, at once, 32px above the icon: clear of it as it is grown under the
  // pointer (19px, the dock's own).
  const dock = className.split(/\s+/).includes("dock");
  return (
    <ul className={`${appGrid} [--icon:72px] grid-cols-[repeat(auto-fill,minmax(96px,1fr))] gap-[28px_8px] max-sm:[--icon:60px] max-sm:grid-cols-[repeat(4,1fr)] ${className}`.trim()} aria-label={skeleton ? undefined : label} ref={skeleton ? undefined : listRef} inert={skeleton || undefined} aria-hidden={skeleton || undefined}>
      {[...items, ...end].map((a, at) => {
        // One at the end is not the drag's: it has no data-id, which is how useHomeDrag knows its cells.
        const fixed = at >= items.length;
        const drag = fixed || skeleton ? undefined : listDrag;
        const handlers = openHandlers(drag ? { ...a, menu: undefined } : a, longPress);
        // The dock holds icons only.
        const widget = dock ? undefined : a.widget;
        const button = (
          <button
            type="button"
            className={widget ? `${appIcon} app-widget [.home-grid_&.app-icon]:w-full [.home-grid_&.app-icon]:grid-rows-[minmax(0,1fr)_auto] [.home-grid_&.app-icon]:justify-items-stretch [.home-grid_&.app-icon]:items-stretch [.home-grid_&.app-icon]:[align-content:stretch] [.home-grid_&.app-icon]:pt-2 [.home-grid_&.app-icon]:px-2 [.home-grid_&.app-icon]:pb-3 [&&.app-widget]:[&>.icon-tile]:absolute [&>.icon-tile]:inset-0 [&>.icon-tile]:m-auto [&>.icon-tile]:invisible` : appIcon}
            aria-label={dock ? a.name : undefined}
            aria-description={[note(a), a.running && "Open"].filter(Boolean).join(", ") || undefined}
            aria-pressed={a.selected || undefined}
            {...handlers}
            onClick={(e) => {
              if (a.choose && chooses(e)) {
                e.preventDefault();
                a.choose();
              } else if (drag?.consumeClick(e.detail)) e.preventDefault();
              else handlers.onClick(e);
            }}
            onPointerDown={(e) => {
              // A press that picks neither warms the app up nor starts a drag.
              if (a.choose && chooses(e)) return;
              handlers.onPointerDown(e);
              drag?.onPointerDown(a.key, e);
            }}
            onContextMenu={openHandlers(a, longPress).onContextMenu}
          >
            {skeleton ? (
              <>
                {widget ? (
                  // The card: a file's is the file itself, whose frame is laid over it (.widget-frame); a folder's
                  // lists what it holds.
                  <span className={widgetCard}>
                    <Skeleton width="100%" height="100%" radius={0} />
                  </span>
                ) : (
                  // Home's grid and dock as their skeleton (HomeSheets.tsx AppGrid skeleton): an icon's tile its size,
                  // a name's line under its middle.
                  <span className="icon-tile w-[var(--icon,72px)] place-items-center overflow-hidden relative [&_img]:w-full [&_img]:h-full [&_img]:object-cover skeleton block flex-none bg-accent [animation:skeleton-pulse_900ms_ease-in-out_infinite_alternate] h-[var(--icon,72px)] rounded-[22.5%] motion-reduce:[animation:none]!" />
                )}
                {!dock && (
                  <span className={appLabel}>
                    <Skeleton width={Math.min(64, 12 + a.name.length * 5)} />
                  </span>
                )}
              </>
            ) : widget ? (
              // A widget: its card, and its name under it. Its own picture is the drag's, for what is in hand.
              <>
                <Tile a={a} />
                <span className={widget.rows ? `${widgetCard} widget-list [--icon:18px] grid-flow-col grid-rows-[repeat(5,auto)] [grid-auto-columns:minmax(0,1fr)] [align-content:start] gap-[10px_16px] p-4 [.home-grid>li[data-widget='large']_&]:grid-rows-[repeat(12,auto)]` : widgetCard} {...{ [WIDGET_SLOT]: a.key }}>
                  {widget.rows ? (
                    widget.rows.length ? (
                      widget.rows.map((row) => (
                        <span key={row.key} className="widget-row flex items-center gap-2 min-w-0 text-[length:12px] leading-[16px] [&>span:last-child]:overflow-hidden [&>span:last-child]:text-ellipsis [&>span:last-child]:whitespace-nowrap">
                          <Tile a={row} />
                          <span>{row.name}</span>
                        </span>
                      ))
                    ) : (
                      <span className={widgetSays}>Nothing in it</span>
                    )
                  ) : widget.state === "failed" ? (
                    <span className={widgetSays}>{a.folder ? "Can't list what's in it" : "Can't show this file"}</span>
                  ) : (
                    widget.state !== "shown" && <Skeleton width="100%" height="100%" radius={0} />
                  )}
                </span>
                <span className={appLabel}>{a.name}</span>
              </>
            ) : (
              <>
                <Tile a={a} />
                <AddedMark added={a.added} size={12} />
                {a.update && <span className="update-badge absolute top-0 left-[calc(50%_+_var(--icon,72px)_/_2_-_10px)] w-3.5 h-3.5 border-2 border-background rounded-[50%] bg-badge [.home-grid_&]:top-3" aria-hidden="true" title={`Update available: ${a.update}`} />}
                {!dock && <span className={appLabel}>{a.name}</span>}
                {a.status && <span className="status-badge absolute top-[calc(var(--icon)_-_13px)] py-px px-1.5 rounded-full bg-background [box-shadow:0_0_0_1px_var(--tile-edge)] text-foreground text-[length:11px] leading-[14px] font-book [.home-grid_&]:top-[calc(var(--icon)_+_3px)]">{a.status}</span>}
              </>
            )}
          </button>
        );
        return (
          <li key={a.key} data-id={fixed ? undefined : a.key} data-widget={widget?.size} className={[fixed && "dock-end [.dock_li+&]:ml-2.5 [.dock_li+&::before]:content-[''] [.dock_li+&::before]:absolute [.dock_li+&::before]:-left-1.5 [.dock_li+&::before]:bottom-[5px] [.dock_li+&::before]:w-px [.dock_li+&::before]:h-9 [.dock_li+&::before]:bg-(color:--dock-line) [.dock_li.dock-end+&]:ml-0 [.dock_li.dock-end+&::before]:content-[none]", a.face && "dock-chat [&_.icon-tile.skeleton]:rounded-[50%]", a.selected && "is-selected [.home-column_.app-list>&.app-row]:bg-[color-mix(in_srgb,var(--kit-blue)_14%,transparent)] [.home-column_.app-list>&.app-row]:[box-shadow:inset_0_0_0_1px_color-mix(in_srgb,var(--kit-blue)_30%,transparent)] [.app-list>&.app-row]:bg-selected", a.running && "is-running [.dock_&::after]:content-[''] [.dock_&::after]:absolute [.dock_&::after]:left-[calc(50%_-_2px)] [.dock_&::after]:bottom-[calc(var(--dock-pad)_/_-2_-_2px)] [.dock_&::after]:w-1 [.dock_&::after]:h-1 [.dock_li&::after]:rounded-[50%] [.dock_&::after]:bg-ink-secondary", widget && "is-widget"].filter(Boolean).join(" ") || undefined}>
            {dock ? <Tooltip trigger={button} offset={32} delay={0}>{a.name}</Tooltip> : button}
          </li>
        );
      })}
    </ul>
  );
}

/**
 * Apps as cards, in the App Store, each drawn as a chat's Settings item is (SettingsCard.tsx) with a border for its
 * ground: the 36px icon, the name, one line under it, and a button: Open once it is added, Add until then. The card
 * itself shows the app's details where an item has them. Two columns where there is room. Home's own list is the same
 * rows in one card: the icon, the name over what the app is, and at the row's end its menu.
 */
export function AppList({ items, label = "Apps" }: { items: AppsItem[]; label?: string }) {
  const longPress = useLongPress();
  return (
    // The App Store's apps as cards, each as the chat's Settings item (.settings-card) with a border for its ground: a
    // 36px icon, the name and one muted line, then Open or Add.
    <ul className={appList} aria-label={label}>
      {items.map((a) => (
        <li key={a.key} className={a.selected ? `${appRow} is-selected [.home-column_.app-list>&.app-row]:bg-[color-mix(in_srgb,var(--kit-blue)_14%,transparent)] [.home-column_&.app-row]:[box-shadow:inset_0_0_0_1px_color-mix(in_srgb,var(--kit-blue)_30%,transparent)] [&.app-row]:bg-selected` : appRow}>
          <button type="button" className="app-row-open [.home-column_&]:[--icon:var(--row)] [.home-column_&]:gap-3 [.home-column_&]:py-1.5 [.home-column_&]:pr-2 [.home-column_&]:pl-1.5 [.home-column_&:focus-visible]:outline-none gap-3 py-2.5 pr-0 pl-2.5 rounded-[inherit] focus-visible:[outline-offset:0] focus-visible:rounded-[inherit] [--icon:36px] flex-1 min-w-0 h-auto flex items-center border-none [background:none] text-foreground [font-family:inherit] text-[length:inherit] [font-style:inherit] leading-[inherit] font-normal text-left cursor-pointer [-webkit-touch-callout:none] select-none focus-visible:[outline:2px_solid_var(--ring)]" aria-description={note(a)} aria-pressed={a.details ? Boolean(a.selected) : undefined} {...openHandlers(a.details ? { ...a, open: a.details } : a, longPress)}>
            <span className="app-row-media flex-none inline-flex">
              <Tile a={a} />
            </span>
            <span className={appRowText}>
              <span className="app-row-title [.home-column_&]:text-[length:13px] [.home-column_&]:leading-[18px] overflow-hidden text-ellipsis whitespace-nowrap text-body leading-body font-normal">{a.name}</span>
              {(a.update || a.status || a.description) && (
                // What the app is, on one line: an app's description leads with a sentence short enough to fit
                // (Dashboard's snippet).
                <span className={a.update ? `${appRowDesc} update [&.app-row-desc]:text-foreground` : appRowDesc}>
                  {a.update ? `Update available: ${a.update}` : [a.status, a.description].filter(Boolean).join(" · ")}
                </span>
              )}
            </span>
          </button>
          {a.added !== undefined && (
            <button type="button" className="button inline-flex items-center justify-center gap-1.5 h-auto py-1.5 px-4 border-0 rounded-full text-ui leading-ui font-book flex-none min-h-8 whitespace-nowrap [transition:background-color_150ms_ease-in-out] [&:is(:hover,_[aria-expanded='true']):not(:disabled)]:bg-foreground bg-muted text-inherit [&:hover:not(:disabled)]:bg-muted [&:hover:not(:disabled)]:[box-shadow:inset_0_0_0_100vmax_var(--hover)] focus-visible:[outline:2px_solid_var(--fg)] focus-visible:outline-offset-2 motion-reduce:[transition:none]! secondary" disabled={a.onHome} aria-label={a.onHome ? `${a.name} is on Home` : `${a.added ? "Open" : "Add"} ${a.name}`} onClick={a.open}>
              {a.onHome ? "On Home" : a.added ? "Open" : "Add"}
            </button>
          )}
          {/* Home's rows: what a right-click opens, for a finger and for who doesn't know to right-click. */}
          {a.menu && (
            // Home's rows' menu button, the shell's IconButton: shown while the row is pointed at or has the focus,
            // and always where nothing points.
            <IconButton
              size="sm"
              icon="more-horizontal"
              className="app-row-more opacity-0 [&.app-row-more]:[transition:opacity_80ms_ease-out,background-color_150ms_ease-in-out,color_150ms_ease-in-out] [.app-row:is(:hover,_:focus-within)>&]:opacity-100 no-hover:opacity-100"
              label={`${a.name}: more`}
              aria-haspopup="menu"
              onClick={(e) => {
                const r = e.currentTarget.getBoundingClientRect();
                a.menu!(r.left, r.bottom + 4);
              }}
            />
          )}
        </li>
      ))}
    </ul>
  );
}

/** Apps while they load: placeholders in the shape of the list's rows (the App Store), or of the grid's icons and names (Home). */
export function AppsSkeleton({ view }: { view: "list" | "grid" }) {
  const widths = [72, 96, 64, 88, 80, 104];
  return view === "grid" ? (
    // Home's apps, and the library's (the View menu's Library, in the same grid), laid out as aiellie.apps' Apps lays
    // its own (apps/apps/src/app.css .apps-grid): as many cells across as fit, each as wide as the room lets it be and
    // 4px from the next, an icon over its name. The whole cell is the app: it lights under the pointer, and a press
    // anywhere on it opens it or drags it; a band starts between the cells. In a column down the middle of Home, as
    // aiellie.apps' Apps has its own (apps/apps/src/app.css .column): six across at most, never off at the left of a
    // wide window. With no icons it takes no room, so what Home says instead is in the middle.
    <ul className={`${appGrid} ${homeGridCells}`}>
      {[...widths, 72, 88].map((w, i) => (
        <li key={i} className="app-icon [.home-grid>li.is-selected_&]:bg-[color-mix(in_srgb,var(--kit-blue)_14%,transparent)] [.home-grid>li.is-selected_&]:[box-shadow:inset_0_0_0_1px_color-mix(in_srgb,var(--kit-blue)_30%,transparent)] [.dock>li.is-selected_&]:relative [.dock>li.is-selected_&::after]:content-[''] [.dock>li.is-selected_&::after]:absolute [.dock>li.is-selected_&::after]:-inset-[1px] [.dock>li.is-selected_&::after]:rounded-[23%] [.dock>li.is-selected_&::after]:bg-[color-mix(in_srgb,var(--kit-blue)_14%,transparent)] [.dock>li.is-selected_&::after]:[box-shadow:inset_0_0_0_2px_var(--kit-blue)] [.dock>li.is-selected_&::after]:pointer-events-none [.dock>li.is-selected_&::after]:[scale:var(--grow)] [.dock>li.is-selected_&::after]:[translate:var(--shift)_0] [.dock>li.is-selected_&::after]:[transform-origin:50%_100%] [.dock>li.is-selected_&::after]:[transition:scale_140ms_cubic-bezier(0.22,1,0.36,1),translate_140ms_cubic-bezier(0.22,1,0.36,1)] flex-col items-center rounded-md text-foreground no-underline outline-none [-webkit-touch-callout:none] select-none [-webkit-tap-highlight-color:transparent] [&_.icon-tile]:[transition:transform_0.16s_ease,filter_0.16s_ease,box-shadow_0.16s_ease] [&:hover_.icon-tile]:[filter:brightness(1.04)] [&:active_.icon-tile]:[transform:scale(0.96)] [&:focus-visible_.icon-tile]:[box-shadow:0_0_0_2px_var(--bg),0_0_0_4px_var(--muted)] relative grid justify-items-center [align-content:start] gap-2.5 h-full pt-4 px-2 pb-3 [.home-grid_&]:rounded-[16px] [&.app-icon.app-icon]:[transition:background-color_80ms_ease-out] [&:is(:hover,_:focus-visible)]:bg-kit-hover [.home-grid_&:active]:bg-kit-press max-sm:px-0">
          <Skeleton width="var(--icon)" height="var(--icon)" radius="22.5%" />
          <Skeleton width={w * 0.6} />
        </li>
      ))}
    </ul>
  ) : (
    <ul className={appList}>
      {widths.map((w, i) => (
        <li key={i} className={appRow}>
          <Skeleton width={36} height={36} radius={10} />
          {/* A row's error wraps under it. */}
          <span className={`${appRowText} skeleton-lines gap-2`}>
            <Skeleton width={w} />
            <Skeleton width={w + 80} />
          </span>
        </li>
      ))}
    </ul>
  );
}

/** An app's open, menu (right-click, long press) and warm-up (press, hover) on whatever opens it. */
function openHandlers(a: AppsItem, longPress: ReturnType<typeof useLongPress>) {
  const lp = longPress.handlers(a.menu);
  return {
    onClick: (e: React.MouseEvent) => {
      if (longPress.swallowClick()) return e.preventDefault();
      a.open();
    },
    onContextMenu: (e: React.MouseEvent<HTMLElement>) => {
      if (!a.menu) return;
      e.preventDefault();
      const r = e.currentTarget.getBoundingClientRect();
      a.menu(e.clientX || r.left + r.width / 2, e.clientY || r.bottom);
    },
    onPointerMove: (e: React.PointerEvent) => {
      lp.onPointerMove(e);
      if (e.pointerType === "mouse" && e.buttons === 0) a.hover?.();
    },
    onPointerLeave: (e: React.PointerEvent) => {
      if (e.pointerType === "mouse" && e.buttons === 0) a.unhover?.();
    },
    onPointerDown: (e: React.PointerEvent) => {
      if (e.button === 0) a.press?.();
      lp.onPointerDown(e);
    },
    onPointerUp: lp.onPointerUp,
    onPointerCancel: () => {
      lp.onPointerCancel();
      a.unhover?.();
      a.unpress?.();
    },
  };
}

/**
 * Are you sure? For deleting data, its action in red; `harmless` for one that takes nothing away, in the plain primary
 * (a fork). `decline`: what the way out says. An onConfirm that answers a promise keeps the dialog up while it runs, its action
 * saying `busy` (else its own name) and nothing else to press, so a slow delete never reads as one that did nothing;
 * the caller closes it when that settles.
 */
export function ConfirmDialog({
  title,
  text,
  action,
  busy,
  harmless,
  decline = "Cancel",
  onClose,
  onConfirm,
}: {
  title: string;
  text: string;
  action: string;
  busy?: string;
  harmless?: boolean;
  decline?: string;
  onClose: () => void;
  onConfirm: () => void | Promise<unknown>;
}) {
  const [running, setRunning] = useState(false);
  return (
    <Dialog
      className={sheetLook}
      role="alertdialog"
      dismissOnBackdrop={!running}
      onCancel={(e) => running && e.preventDefault()}
      onClose={onClose}
      heading={title}
      description={<p>{text}</p>}
      actions={
        <>
          <button className={ghostButton} autoFocus disabled={running}>
            {decline}
          </button>
          <button
            type="button"
            className={harmless ? undefined : "danger"}
            disabled={running}
            aria-busy={running}
            onClick={() => {
              const run = onConfirm();
              if (!run) return;
              setRunning(true);
              void run.finally(() => setRunning(false));
            }}
          >
            {running ? (busy ?? action) : action}
          </button>
        </>
      }
    />
  );
}

/** Open by URL, in Home's Add menu. */
export function AddAppSheet({ onClose, onSubmit }: { onClose: () => void; onSubmit: (value: string) => Promise<void> }) {
  const copy = OPEN_BY_URL;
  const dialog = useRef<HTMLDialogElement>(null);
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // The design system's TextField: a failed try shakes the field once, turns its edge red and slides the message in
  // under it. The next keystroke clears it.
  const field = useRef<HTMLLabelElement>(null);
  const fail = (message: string) => {
    setError(message);
    setBusy(false);
    const el = field.current;
    if (!el) return;
    el.classList.remove("shaking");
    void el.offsetWidth;
    el.classList.add("shaking");
    el.querySelector("input")?.focus();
  };
  return (
    <Dialog
      ref={dialog}
      className={sheetLook}
      dismissOnBackdrop
      onClose={onClose}
      heading={copy.heading}
      description={<p>{copy.description}</p>}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (busy || !value.trim()) return;
          setBusy(true);
          setError(null);
          onSubmit(value.trim()).then(
            () => dialog.current?.close(),
            (err: unknown) => fail(err instanceof Error ? err.message : String(err)),
          );
        }}
      >
        <label ref={field} className="app-field [&.shaking]:[animation:field-shake_400ms_ease-in-out] [&_input]:[border:none] [&_input]:[outline:none] [&.app-field]:[&_input]:text-body motion-reduce:[&.shaking]:[animation:none]! [.create-app-name_&]:flex-1 [.create-app-name_&]:min-w-0 flex items-center gap-2 h-9 py-0 px-3.5 border border-border rounded-full bg-background text-muted-foreground cursor-text [transition:border-color_150ms_ease-in-out,box-shadow_150ms_ease-in-out] focus-within:border-focus-line [&.app-field]:data-invalid:border-danger data-invalid:[box-shadow:inset_0_0_0_0.5px_var(--danger)] [&_svg]:flex-none [&_input]:flex-1 [&_input]:min-w-0 [&_input]:h-full [&_input]:p-0 [&_input]:border-none [&_input]:outline-none [&_input]:[background:none] [&_input]:text-foreground [&_input]:[font-family:inherit] [&_input]:[font-style:inherit] [&_input]:leading-[inherit] [&_input]:text-body [&_input]:font-normal [&_input::placeholder]:text-placeholder [&_input::placeholder]:font-normal" data-invalid={error ? "" : undefined}>
          <Icon name="link-01" />
          <input
            type="text"
            inputMode="url"
            autoFocus
            aria-label={copy.label}
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? "app-field-error" : undefined}
            placeholder={copy.placeholder}
            value={value}
            readOnly={busy}
            onChange={(e) => {
              setValue(e.target.value);
              setError(null);
            }}
            spellCheck={false}
            autoCapitalize="off"
            autoComplete="url"
          />
        </label>
        {error && (
          <p id="app-field-error" className={appFieldError} role="alert">
            {error}
          </p>
        )}
        <div className={dialogActions}>
          <button type="button" className="ghost" onClick={() => dialog.current?.close()}>
            Cancel
          </button>
          <button disabled={busy || !value.trim()}>{busy ? "Opening…" : "Open"}</button>
        </div>
      </form>
    </Dialog>
  );
}

interface SheetCopy {
  heading: string;
  description: string;
  label: string;
  placeholder: string;
}

const OPEN_BY_URL: SheetCopy = {
  heading: "Open by URL",
  description: "A web app hosted on its own server, with a web app manifest. It runs in its own sandbox, like any app.",
  label: "App URL",
  placeholder: "https://example.com/app/",
};
