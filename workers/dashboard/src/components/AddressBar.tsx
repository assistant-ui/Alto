// The bar in the middle of the header, as a browser's address field: what is open in front, by its app. The tabs under
// it are files, and pages of Alto's own; the bar says the app the one in front is in, as the field says a page's site.
// Pressed (or ⌘K), it turns into a field to search from, with what it finds in a list under it (AddressField.tsx). On a
// phone, too narrow for that, it opens Search's dialog (QuickOpen.tsx). With nothing in front that is an app or a page
// with a tab (Home, a new tab), it says what it is for.
import { lazy, useRef } from "react";
import { NEW_TAB_ID, isPageTabId, startAppId, isStartId } from "../lib/tab-ids";
import { useTabInfo } from "../lib/tabs";
import { AppIcon } from "./AppIcon";
import { LazyPart } from "./ErrorBoundary";
import { Icon } from "./Icon";
import { Skeleton, SkeletonReveal } from "./SkeletonReveal";
import { TabIcon } from "./TabParts";
import { Tooltip } from "./Tooltip";

const load = () => import("./AddressField");
const AddressField = lazy(() => load().then((m) => ({ default: m.AddressField })));
/** Its field's code, ahead of a press. */
export const loadAddressField = () => void load().catch(() => {});

/** The bar's ground: the kit's hover ground, quiet until the pointer is on it. As high as the header's other bars: 32px; on a phone 36, for a finger. */
const ground = "w-full min-w-0 h-8 max-desk:h-9 flex items-center gap-2 px-3 rounded-full text-ui leading-ui [--icon:16px] [&>svg]:flex-none [&_.icon-tile]:rounded-xs [transition:background-color_120ms_ease-out]";
const quiet = `${ground} bg-[color-mix(in_srgb,var(--kit-hover)_70%,transparent)]`;

/** `id`: what is in front, a tab or a draft, if anything. `open`: it is the field. */
export function AddressBar({ id, open, onOpen, onClose }: { id?: string; open: boolean; onOpen: () => void; onClose: () => void }) {
  const info = useTabInfo(id ?? "");
  const button = useRef<HTMLButtonElement>(null);
  const shows = !!id && id !== NEW_TAB_ID;
  // A file's tab is named for the file: here it is the app the file is in.
  const name = info?.app?.name ?? info?.name;
  const icon = shows && info && (isPageTabId(id) ? <TabIcon info={info} name={name!} id={id} size={16} /> : <AppIcon name={name!} icon={info.icon} appKey={isStartId(id) ? startAppId(id) : info.appKey} />);

  const rest = (
    <button
      ref={button}
      type="button"
      className={`address-bar ${quiet} justify-center border-0 text-(color:--kit-ink-3) [font-family:inherit] font-normal outline-none cursor-text [&:is(:hover,:focus-visible)]:bg-kit-hover`}
      aria-label={shows && name ? `${name}. Search` : "Search"}
      aria-haspopup="listbox"
      onPointerEnter={loadAddressField}
      onClick={onOpen}
    >
      {shows ? (
        <SkeletonReveal loading={!name} skeleton={<span className="h-full flex items-center"><Skeleton width={72} /></span>}>
          <span className="flex items-center justify-center gap-2 min-w-0 text-ink [&>svg]:flex-none">
            {icon}
            <span className="min-w-0 overflow-hidden text-ellipsis whitespace-nowrap">{name}</span>
          </span>
        </SkeletonReveal>
      ) : (
        <>
          <Icon name="search-01" size={16} />
          <span className="min-w-0 overflow-hidden text-ellipsis whitespace-nowrap">Search</span>
        </>
      )}
    </button>
  );
  if (!open) return <Tooltip trigger={rest} shortcut="mod+k" side="bottom">Search</Tooltip>;
  return (
    <LazyPart loading={<div className={quiet} />} onFail={onClose}>
      <AddressField
        className={`${ground} bg-kit-hover`}
        name={shows ? name : undefined}
        icon={icon || undefined}
        onClose={(refocus) => {
          onClose();
          // Escape: the keyboard goes on from the bar.
          if (refocus) requestAnimationFrame(() => button.current?.focus());
        }}
      />
    </LazyPart>
  );
}
