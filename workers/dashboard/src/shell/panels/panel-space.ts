import { createContext } from "react";

/** The room a panel takes from the page beside it: a card has 8px on both its sides. */
export const roomOf = (width: number, floats: boolean) => width + (floats ? 16 : 0);

/** What the shell knows of the panels of the pane in front, where that is a page of its own (isPagePane): the room the open one takes, and whether it is a sheet. `frame`: the page is an app's own, which has none. */
export interface PanePanels {
  taken: number;
  sheet: boolean;
  frame?: boolean;
}
/** That page says it here as it changes, so the assistant's button in the corner keeps clear of them. */
export const TellPanePanels = createContext<(now: PanePanels) => void>(() => {});

/**
 * The place beside the shell's own page in front, for a panel of that page's (BesidePage): over the window from Alto's sidebar to
 * the assistant's panel, and what tells the shell how much room the panel takes there. Undefined for a page
 * that isn't in front: a tab's picture, or under all tabs.
 */
export const BesidePageContext = createContext<{ place: HTMLElement; tell: (now: PanePanels) => void } | undefined>(undefined);

/** Where Customize has what is of the page in front, for a page that draws that itself (a new tab's); undefined while Customize isn't open. */
export const CustomizeSlot = createContext<HTMLElement | null>(null);
