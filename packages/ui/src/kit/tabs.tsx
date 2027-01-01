// The documents open in a side panel, as tabs across its top. Copied from the Base design system (its TabStrip), sizes and all.
import type { ReactNode } from "react";
import { IconButton } from "./icon-button";
import { Icon, type AnyIcon } from "./icons";
import { Skeleton } from "./motion";
import { Strip } from "./strip";

/** `media`: its own picture, in place of an icon. `fixed`: it can't be closed, and is as wide as its label. */
export interface StripTab {
  id: string;
  label: string;
  /** What it is of: a brand's mark, from `alto-ui/kit/logos`, for a brand's site or file. */
  icon?: AnyIcon;
  /** Its own picture, such as a site's icon, in place of `icon`. */
  media?: ReactNode;
  fixed?: boolean;
  /** What it is of isn't read yet: it has its shape, and `label` is for a screen reader. */
  waiting?: boolean;
}

/**
 * Tabs across the top of a side panel, for one of `Panels`' `headers`. They get narrower as there are more, then scroll.
 * `add`: the plus after the last one, an `IconButton` or a `Menu` with one. What the open one shows is the page's to draw,
 * as a `tabpanel`.
 */
export function TabStrip({ label, tabs, value, onChange, onClose, add }: { label: string; tabs: StripTab[]; value: string; onChange: (id: string) => void; onClose?: (id: string) => void; add?: ReactNode }) {
  return (
    <Strip
      label={label}
      value={value}
      onChange={onChange}
      add={add}
      tabs={tabs.map((tab) => ({
        id: tab.id,
        fixed: tab.fixed,
        label: tab.waiting ? tab.label : undefined,
        body: (
          <>
            {tab.waiting ? <Skeleton width={16} height={16} radius={5} /> : tab.icon ? <Icon name={tab.icon} size={14} /> : tab.media}
            {tab.waiting ? <Skeleton width={56} /> : <span>{tab.label}</span>}
          </>
        ),
        end: onClose && <IconButton icon="close" size={12} side="left" data-many label={`Close ${tab.label}`} onClick={() => onClose(tab.id)} />,
      }))}
    />
  );
}
