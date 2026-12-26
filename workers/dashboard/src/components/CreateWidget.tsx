// Create as a widget, among a new tab's tiles (start/NewTabPane.tsx), as a phone's home screen has one: the New app
// dialog (StartDialog.tsx) without the dialog, as much of it as its size holds. Small is one button, which opens the
// dialog; medium has the ways to start; large also the apps to start with a copy of. Its card, its sizes and its menu
// (a right-click, or a touch held on it) are those of Home's widgets (HomeSheets.tsx, pages/Dashboard.tsx).
import { useState } from "react";
import type { AppSummary } from "../lib/apps";
import { say } from "../lib/say";
import { AppIcon } from "./AppIcon";
import { WIDGET_SIZES, type FileWidget } from "./FileWidgets";
import { useLongPress } from "./HomeSheets";
import { Icon } from "./Icon";
import { widgetCard } from "./looks";
import { Menu, MenuChoices, MenuItem, MenuSeparator } from "./Menu";
import { useAddMenu } from "./NewApp";

export type WidgetSize = FileWidget["size"];

/** Its cells among tiles 96px wide and 102px high, 4px apart; where four don't fit side by side it is as wide as the page. */
const SPANS: Record<WidgetSize, string> = {
  small: "col-span-2 row-span-2 h-52",
  medium: "col-span-full @min-[396px]:col-span-4 row-span-2 h-52",
  large: "col-span-full @min-[396px]:col-span-4 row-span-4 h-105",
};

// What is pressed in it: a ground of its own on the card, its corner the card's less the gap between them.
const press =
  "h-auto border-0 bg-muted text-ink [font-family:inherit] font-normal outline-none [transition:background-color_120ms_ease-out] [&:is(:hover,:focus-visible)]:bg-accent active:bg-accent";
const way = `${press} min-w-0 grid content-center justify-items-center gap-2 p-2 rounded-[12px] text-ui leading-ui text-center`;

/** `copies`: the apps one can start with a copy of. */
export function CreateWidget({ size, copies, onSize, onRemove }: { size: WidgetSize; copies: AppSummary[]; onSize: (size: WidgetSize) => void; onRemove: () => void }) {
  const add = useAddMenu();
  const longPress = useLongPress();
  const [menu, setMenu] = useState<{ x: number; y: number }>();
  const [copying, setCopying] = useState<string>();
  const copy = (app: AppSummary) => {
    setCopying(app.id);
    add
      .fork(app)
      .catch((e: unknown) => say(e instanceof Error ? e.message : String(e), true))
      .finally(() => setCopying(undefined));
  };
  return (
    <li className={`${SPANS[size]} min-w-0 flex flex-col gap-2 p-2`}>
      {/* The menu is beside the card, not in it, or the card would take a press in it for the one that ends its own long press. */}
      <div
        className={`${widgetCard} flex-1 [-webkit-touch-callout:none] select-none`}
        role="group"
        aria-label="Create"
        {...longPress.handlers((x, y) => setMenu({ x, y }))}
        onClickCapture={(e) => longPress.swallowClick() && (e.preventDefault(), e.stopPropagation())}
        onContextMenu={(e) => {
          e.preventDefault();
          const at = e.currentTarget.getBoundingClientRect();
          setMenu({ x: e.clientX || at.left + at.width / 2, y: e.clientY || at.bottom });
        }}
      >
        {size === "small" ? (
          <button type="button" className="h-full flex flex-col items-start justify-between p-3.5 border-0 rounded-[inherit] bg-transparent text-ink [font-family:inherit] font-normal text-start outline-none [transition:background-color_120ms_ease-out] [&:is(:hover,:focus-visible)]:bg-muted" aria-haspopup="dialog" onClick={add.start}>
            <span className="grid place-items-center size-9 rounded-full bg-solid text-background">
              <Icon name="add-01" size={18} />
            </span>
            <span className="flex flex-col gap-0.5">
              <span className="text-body leading-body font-medium">New app</span>
              <span className="text-caption leading-caption text-muted-foreground">From scratch, with the assistant, or as a copy</span>
            </span>
          </button>
        ) : (
          <div className="min-h-0 flex flex-col gap-2 p-2.5">
            <div className={`grid grid-cols-2 gap-2 ${size === "medium" ? "flex-1 min-h-0" : "flex-none h-24"}`}>
              <button type="button" className={way} onClick={add.create}>
                <Icon name="pencil-edit-02" size={20} />
                Start from scratch
              </button>
              <button type="button" className={way} onClick={add.assistant}>
                <Icon name="sparkles" size={20} />
                Make it with the assistant
              </button>
            </div>
            <div className="flex-none flex gap-1.5">
              {add.more.map((m) => (
                <button key={m.label} type="button" className={`${press} flex-auto min-w-0 min-h-7 flex items-center justify-center gap-1.5 py-0 px-2 rounded-full text-caption leading-caption whitespace-nowrap @max-[396px]:[&>svg]:hidden`} onClick={m.onClick}>
                  <Icon name={m.icon} size={14} />
                  {m.label}
                </button>
              ))}
            </div>
            {size === "large" && (
              <>
                <h3 className="flex-none m-0 pt-2 px-1 text-ui leading-ui font-normal text-muted-foreground">Start with a copy of an app</h3>
                {copies.length ? (
                  <ul className="flex-1 min-h-0 -mb-2.5 pb-2.5! overflow-y-auto [overscroll-behavior:contain] [scrollbar-width:thin] list-none m-0 p-0 grid grid-cols-[repeat(auto-fill,minmax(80px,1fr))] [align-content:start] gap-1 [--icon:44px]">
                    {copies.map((app) => (
                      <li key={app.id} className="min-w-0">
                        <button type="button" className={`${press} w-full bg-transparent! flex flex-col items-center gap-1.5 py-2 px-1 rounded-[12px] text-caption leading-caption [&:is(:hover,:focus-visible)]:bg-muted! disabled:opacity-50`} disabled={!!copying} aria-busy={copying === app.id || undefined} onClick={() => copy(app)}>
                          <AppIcon name={app.name} icon={app.icon} appKey={app.key} />
                          <span className="max-w-full overflow-hidden text-ellipsis whitespace-nowrap">{app.name}</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="m-0 px-1 text-ui leading-ui text-ink-subtle">Apps you add show up here.</p>
                )}
              </>
            )}
          </div>
        )}
      </div>
      <span className="flex-none text-ui leading-ui text-ink text-center" aria-hidden>
        Create
      </span>
      {menu && (
        <Menu label="Create" x={menu.x} y={menu.y} onClose={() => setMenu(undefined)}>
          <MenuChoices label="Show as" value={size} options={WIDGET_SIZES} onChange={onSize} />
          <MenuSeparator />
          <MenuItem icon="remove-circle" danger onClick={onRemove}>
            Remove widget
          </MenuItem>
        </Menu>
      )}
    </li>
  );
}
