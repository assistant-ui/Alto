// Where the reader left each page (alto-ui/places), for the pages under it: the landing page keeps them from its start
// (main.tsx), Alto's shell while one of them is open (src/pages/explore.tsx). None in a picture of a tab.
import { createContext, type RefObject } from "react";
import type { Places } from "alto-ui/places";

/** Whether this is only a picture of the page (src/shell/tabs/live-tab.tsx): the address, its #part and the browser tab's name are another page's. */
export const Pictured = createContext(false);
export const PlacesHere = createContext<RefObject<Places | null>>({ current: null });
