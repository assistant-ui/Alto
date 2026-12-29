// A card on an app's start page (start-pane.tsx): a tile with a page on it, over a name and a line about it. The app's
// files are these, and what a new file can start from (the manifest's alto.templates).
import { useEffect, useRef, useState, type ReactNode } from "react";
import { AppIcon } from "../../components/app-icon";
import { Skeleton } from "../../components/skeleton-reveal";
import { LivePage, WIDGET_SCALE, type WidgetState } from "../../files/browser/file-widgets";
import type { InstalledApp } from "../records/model";
import { cleanAppPath } from "../../shell/tabs/navigation/location";
import type { AppTemplate } from "../../../../../packages/app-bundle/src/swbn/manifest";

/** The cards, side by side: as many as fit, two across on a phone. */
export const cardGrid = "start-grid list-none m-0 p-0 grid grid-cols-[repeat(auto-fill,minmax(168px,1fr))] gap-[24px_16px]";
export const cardItem = "start-item relative grid gap-0.5 text-center [&:is(:hover,_:focus-within,_[data-menu])_:is(.start-more,_.start-pin)]:opacity-100";
export const cardButton = "start-card w-full h-auto block p-0 [border:none] rounded-xl [background:none] text-foreground [font-family:inherit] text-[length:inherit] [font-weight:inherit] [font-style:inherit] leading-[inherit] text-center [outline:none] cursor-pointer [button&:disabled]:opacity-60 disabled:cursor-default";
/** The tile: a soft ground the page stands on, which runs off its bottom edge. Its tone deepens under the pointer and for the focused card, the one Enter opens. Selected, it has Home's wash of blue and its thin edge. */
export const cardTile = "start-sheet relative aspect-[7/5] mb-2 pt-[11%] px-[19%] pb-0 flex overflow-hidden rounded-widget bg-muted [transition:background-color_150ms_ease-out] [.start-item:is(:hover,_:focus-within,_[data-menu])_&]:bg-hover [&.start-sheet]:[.start-item[data-selected]_&]:bg-[color-mix(in_srgb,var(--kit-blue)_14%,transparent)] outline outline-border [.start-item[data-selected]_&]:outline-[color-mix(in_srgb,var(--kit-blue)_30%,transparent)]";
export const cardName = "start-card-name block py-0 px-1 overflow-hidden text-ellipsis whitespace-nowrap text-ui leading-[20px]";
export const cardMeta = "start-card-meta flex items-center justify-center gap-1 min-w-0 py-0 px-1 text-caption text-muted-foreground [&_svg]:flex-none";

/** The page on a tile: the name as its title, and its app's icon small under it. */
export function CardPage({ app, children }: { app: InstalledApp; children: ReactNode }) {
  return (
    <span className="start-page [--icon:16px] flex-1 min-w-0 flex flex-col items-start gap-2 pt-3 px-3 pb-0 rounded-[var(--radius-md)_var(--radius-md)_0_0] bg-background text-left [transition:translate_250ms_cubic-bezier(0.22,1,0.36,1)] [button.start-card:hover:not(:disabled)_&]:[translate:0_-2px] [&_.icon-tile]:flex-none [&_.icon-tile]:rounded-[24%] motion-reduce:[transition:none]!">
      <span className="start-page-title max-w-full [display:-webkit-box] [-webkit-box-orient:vertical] [-webkit-line-clamp:2] overflow-hidden wrap-anywhere text-[length:15px] leading-[19px] font-book tracking-[-0.01em]">{children}</span>
      <AppIcon name={app.name} icon={app.icon} appKey={app.key} />
    </span>
  );
}

/** Where a template's live page is: over its card's tile. */
const tilePage = "absolute z-1 top-0 inset-x-0 aspect-[7/5] overflow-hidden rounded-widget pointer-events-none [transition:opacity_400ms_ease] motion-reduce:[transition:none]!";

/** `live`: the page is there to be seen, so its card shows the template itself. */
function TemplateCard({ app, template, live, disabled, onStart }: { app: InstalledApp; template: AppTemplate; live: boolean; disabled: boolean; onStart: () => void }) {
  const card = useRef<HTMLLIElement>(null);
  const [seen, setSeen] = useState(false);
  const [state, setState] = useState<WidgetState>();
  useEffect(() => {
    const sees = new IntersectionObserver((told) => told.some((e) => e.isIntersecting) && (setSeen(true), sees.disconnect()));
    sees.observe(card.current!);
    return () => sees.disconnect();
  }, []);
  return (
    // `isolate`: the page's bar stays over it.
    <li ref={card} className={`${cardItem} isolate`}>
      <button type="button" className={cardButton} disabled={disabled} aria-label={`New file from ${template.name}`} onClick={onStart}>
        <span className={cardTile}>
          {live && state !== "failed" && state !== "still" ? (
            !state && <span className="absolute inset-0 grid [&>.skeleton]:h-full"><Skeleton width="100%" radius={0} /></span>
          ) : (
            <CardPage app={app}>{template.name}</CardPage>
          )}
        </span>
      </button>
      {live && seen && <LivePage of={`${app.bundleHash} ${template.path}`} show={async () => ({ appId: app.id, path: cleanAppPath(template.path) })} scale={WIDGET_SCALE.small} className={tilePage} onState={setState} />}
      <span className={cardName}>{template.name}</span>
      <span className={cardMeta}>Template</span>
    </li>
  );
}

/** What a new file can start from, as cards beside each other like the files'. A press makes one that opens at the template's page, where the app fills it in. */
export function TemplateCards({ app, templates, live, disabled, onStart }: { app: InstalledApp; templates: readonly AppTemplate[]; live: boolean; disabled: boolean; onStart: (template: AppTemplate) => void }) {
  return (
    <ul className={`${cardGrid} mt-6`} aria-label="Templates">
      {templates.map((t) => (
        <TemplateCard key={t.path} app={app} template={t} live={live} disabled={disabled} onStart={() => onStart(t)} />
      ))}
    </ul>
  );
}

/** The cover of a panel about the app: `children` over its icon's own colors, soft. */
export function AppCover({ app, children }: { app: InstalledApp; children: ReactNode }) {
  return (
    <>
      {app.icon && <img className="absolute -z-1 -inset-x-[10%] -inset-y-[40%] w-[120%] h-[180%] object-cover [filter:blur(48px)_saturate(1.4)] opacity-45 pointer-events-none" src={app.icon} alt="" aria-hidden draggable={false} />}
      {children}
    </>
  );
}
