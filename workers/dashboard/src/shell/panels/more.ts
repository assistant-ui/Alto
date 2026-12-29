import type { IconName } from "../../components/icon";

/** What More's menu has (layout.tsx), each a panel of its own (shell/panels/more-panel.tsx). `tools` is for a tab whose file has them. */
export const MORE_VIEWS = [
  { id: "tabs", label: "Tabs", icon: "left-to-right-list-bullet" },
  { id: "tools", label: "Agent tools", icon: "wrench-01" },
  { id: "customize", label: "Customize", icon: "magic-wand-01" },
  { id: "settings", label: "Settings", icon: "settings-01" },
] as const satisfies readonly { id: string; label: string; icon: IconName }[];
export type MoreView = (typeof MORE_VIEWS)[number]["id"];

export const OPEN_MORE = "alto:open-more";
/** Opens More's panel, beside the page that is open, at `view`. `earlier`: at Customize's way back to the earlier Home. */
export const openMore = (view: MoreView, earlier?: boolean) => void window.dispatchEvent(new CustomEvent(OPEN_MORE, { detail: { view, earlier } }));
