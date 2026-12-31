// Apps (/apps): every app there is, a page of the shell's own. The person's come first, in Home's order, which a drag here
// changes too, then the ones they haven't added. A right-click, or a touch held still, opens an app's menu. "apps" is a
// reserved handle, and an open app's tab is under it (/apps/<id>).
import { useEffect, useMemo, useState, type MouseEvent } from "react";
import { useAppActs, type Opens } from "../apps/catalog/app-acts";
import { useStoreAccess } from "../apps/catalog/catalog";
import { useAdding } from "../apps/catalog/use-adding";
import { useOthers } from "../apps/catalog/use-others";
import type { AppSummary } from "../apps/records/model";
import { useAccount } from "../account/session";
import { AppIcon } from "../components/app-icon";
import { Tile, appThing, useApps } from "../components/app-tiles";
import { alone, pageGrows } from "../components/looks";
import { Menu, MenuItem } from "../components/menu";
import { Skeleton, SkeletonReveal } from "../components/skeleton-reveal";
import { openApp } from "../files/opening/open-app";
import { useOpenApp } from "../files/opening/use-open-app";
import { mine } from "../apps/records/brought";
import { isOurPlace } from "../apps/catalog/public-apps";
import { failed } from "../shell/panels/say";
import { useStorePlace } from "../apps/catalog/store-role";
import { setAppsOrder } from "../shell/home/actions";
import { useHomeDrag } from "../shell/home/use-home-drag";

const grid = "list-none m-0 p-0 grid grid-cols-[repeat(auto-fill,minmax(104px,1fr))] max-desk:grid-cols-[repeat(auto-fill,minmax(84px,1fr))] gap-1 [--icon:56px] [&>li.is-dragging]:opacity-35 [&>li.is-lifted_.icon-tile]:[transform:scale(1.08)]";
const heading = "m-0 px-2 pb-2 text-ui leading-ui font-normal text-kit-ink-2";

export function Apps() {
  const listed = useApps();
  const apps = useMemo(() => listed && mine(listed), [listed]);
  const { others, coming } = useOthers(apps);
  const guest = useAccount().status === "signed-out";
  const store = useStorePlace().name;
  const storeShown = useStoreAccess();
  const { goFromHere } = useOpenApp(failed);
  const [menu, setMenu] = useState<{ of: string; x: number; y: number } | null>(null);
  const { add } = useAdding();
  // Where a drag has put them, till the list is read again with that saved.
  const [moved, setMoved] = useState<string[] | null>(null);
  useEffect(() => setMoved(null), [apps]);
  const order = moved ?? apps?.map((a) => a.id) ?? [];
  const drag = useHomeDrag({
    layout: order,
    picked: [],
    onLift: (of, x, y) => setMenu({ of, x, y }),
    onDragStart: () => setMenu(null),
    onMove: setMoved,
    onDrop: (next, changed) => {
      setMoved(changed ? next : null);
      if (changed) void setAppsOrder(next, storeShown).catch((e) => (setMoved(null), failed(e)));
    },
  });
  const open = (what: Opens) => void what().then(goFromHere(), failed);
  const openMine = (app: AppSummary) => open(() => openApp(app.id));
  const acts = useAppActs(apps ?? [], { openApp: openMine, open, fail: failed });
  const at = (of: string) => (e: MouseEvent) => {
    e.preventDefault();
    setMenu({ of, x: e.clientX, y: e.clientY });
  };
  const app = apps?.find((a) => a.id === menu?.of);
  const other = others.find((o) => o.did === menu?.of);
  return (
    // A column down the middle, as Trash's is.
    <div className={`apps ${pageGrows} flex-1 min-w-0 box-border w-full max-w-252 mx-auto pt-12 px-6 pb-[var(--corner-room)] text-body leading-body max-desk:pt-6 max-desk:px-4`}>
      <h1 className="m-0 px-2 text-title-lg leading-8 font-medium tracking-[-0.01em]">Apps</h1>
      <div className="mt-6">
        <SkeletonReveal loading={!apps || (!apps.length && coming)} skeleton={<TilesSkeleton />}>
          {apps?.length === 0 && !others.length && (
            <div className={alone}>
              <p>No apps yet. Find some in {store}.</p>
            </div>
          )}
          {order.length > 0 && <h2 className={heading}>Your apps</h2>}
          <ul ref={drag.grid} className={`${grid} not-empty:mb-8`} aria-label="Your apps">
            {order.flatMap((id) => {
              const app = apps?.find((a) => a.id === id);
              return app
                ? [
                    <li key={id} data-id={id} className="min-w-0">
                      <Tile thing={appThing(app)} onPick={(e) => !drag.consumeClick(e.detail) && openMine(app)} onPointerDown={(e) => drag.onPointerDown(id, e)} onContextMenu={at(id)} />
                    </li>,
                  ]
                : [];
            })}
          </ul>
          {others.length > 0 && (
            <section aria-labelledby="apps-others">
              <h2 id="apps-others" className={heading}>{guest ? "Not added yet. No account needed." : "Not added yet"}</h2>
              <ul className={grid}>
                {others.map((o) => (
                  <li key={o.did} className="min-w-0">
                    <Tile thing={{ name: o.name, ours: isOurPlace(o.did), picture: <AppIcon name={o.name} icon={o.icon} appKey={o.did} /> }} onPick={() => open(o.open)} onContextMenu={at(o.did)} />
                  </li>
                ))}
              </ul>
            </section>
          )}
        </SkeletonReveal>
      </div>
      {menu && (app || other) && (
        <Menu label={(app ?? other)!.name} x={menu.x} y={menu.y} onClose={() => setMenu(null)}>
          {app ? (
            acts.items(app)
          ) : (
            <>
              <MenuItem icon="arrow-up-right-01" onClick={() => open(other!.open)}>
                Open
              </MenuItem>
              <MenuItem icon="add-01" onClick={() => void add(other!, other!.add)}>
                Add to your apps
              </MenuItem>
            </>
          )}
        </Menu>
      )}
      {acts.info}
    </div>
  );
}

/** The tiles while they are read, in their own shape. */
const TilesSkeleton = () => (
  <ul className={grid}>
    {[48, 64, 40, 56, 48, 72, 40, 56].map((w, i) => (
      <li key={i} className="flex flex-col items-center gap-3 pt-3 pb-2">
        <Skeleton width={56} height={56} radius={14} />
        <Skeleton width={w} />
      </li>
    ))}
  </ul>
);
