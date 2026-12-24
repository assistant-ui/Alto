// The App Store's entries everyone gets, not only its members (who alone may read public/apps/catalog.json): each word
// for word as the catalog lists it, which scripts/app-icons.ts checkCatalog holds them to at build. And the apps Home
// has an icon for before the person has them (SLOTS, STARTERS), each of which can be removed as any app can.
import { copyOf, firstPartyDids } from "../../app-moves.ts";

/** Stickies: its folder is public, as every app's this dashboard is the DID host of. */
export const STICKIES_ENTRY = {
  id: "did:web:alto-os.com:apps:stickies",
  name: "Stickies",
  category: "create",
  description: "Sticky notes on one board. Jot one down, give it a color, and it is live for everyone on the board and for their agents.",
  icon: "stickies/icon.svg",
  publisher: "alto-os.com",
  feed: "stickies/feed.json",
  bundle: "stickies/stickies.wbn",
};

/** Draw: its folder is public too (workers/dashboard/store.ts): its install links and feed predate the store. */
export const DRAW_ENTRY = {
  id: "did:web:simonfarshid.com:apps:draw",
  name: "Draw",
  category: "create",
  description: "Shared whiteboards.",
  needs: "sign-in",
  icon: "draw/icon.svg",
  publisher: "simonfarshid.com",
  feed: "draw/updates.json",
  bundle: "draw/draw.wbn",
};

/** Canvas: its folder is public, as Stickies' is. */
export const CANVAS_ENTRY = {
  id: "did:web:alto-os.com:apps:canvas",
  name: "Canvas",
  category: "create",
  description: "Boards without edges. Draw, write, drop in shapes, stickies and pictures, and connect them, live for everyone on the board and for their agents.",
  icon: "canvas/icon.svg",
  publisher: "alto-os.com",
  feed: "canvas/feed.json",
  bundle: "canvas/canvas.wbn",
};

/** Browse: its folder is public, as Stickies' is. Home's dock starts with it, for everyone (SLOTS). */
export const BROWSE_ENTRY = {
  id: "did:web:alto-os.com:apps:browse",
  name: "Browse",
  category: "system",
  description: "Your files on every host, as a file manager shows them: places in a sidebar, folders, search, Trash.",
  icon: "browse/icon.svg",
  publisher: "alto-os.com",
  feed: "browse/feed.json",
  bundle: "browse/browse.wbn",
};

/**
 * What a signed-out Home starts with on its desktop, in this order (pages/Dashboard.tsx). Both work with no account,
 * on a board kept on this device. Draw was the second until Canvas took its place: it is still in the App Store.
 */
export const STARTERS = [STICKIES_ENTRY, CANVAS_ENTRY];
/** Every entry here that Home shows whoever is signed in: each is held to the catalog's at build (scripts/app-icons.ts checkCatalog). */
export const FOR_EVERYONE = [...STARTERS, BROWSE_ENTRY];

/**
 * The store's apps Home has an icon for before they are here, by that icon's key, which stays the app's once it is here:
 * so its place, and its removal, are kept whether it is installed, updated or moved to another DID. Browse and Alto
 * examples start in the dock, Files in the library alone (pages/Dashboard.tsx DOCKED, TUCKED).
 */
export const SLOTS: Record<string, string> = {
  browse: BROWSE_ENTRY.id,
  examples: "did:web:appos.assistant-ui.workers.dev:mint:assistant-ui:examples",
  files: "did:web:appos.assistant-ui.workers.dev:apps:files",
};
/** The key of SLOTS each of these apps that is one of them has on Home, by its id here. */
export const slotKeys = (apps: readonly { id: string; bundleId?: string }[]): Map<string, string> =>
  new Map(
    Object.entries(SLOTS).flatMap(([key, did]) => {
      const here = copyOf(apps, did);
      return here ? [[here.id, key] as const] : [];
    }),
  );
/** What the key of the icon of an app a signed-out Home starts with (STARTERS) begins with, before the app's DID. */
export const STARTER = "starter:";
/** That key for the app `did`: by the oldest DID it had, so where it was put, and that it was taken off, outlast its move. */
export const starterKey = (did: string) => STARTER + firstPartyDids(did).at(-1);

/** The keys of the icons that stand for the app `did` while it isn't here: none for most. Removing the app takes them off Home too (apps.ts removeApp), and adding it, however it is added, puts them back (addApp). */
export function standInKeys(did: string): string[] {
  const dids = firstPartyDids(did);
  return [...Object.keys(SLOTS).filter((key) => dids.includes(SLOTS[key]!)), ...STARTERS.filter((e) => dids.includes(e.id)).map((e) => starterKey(e.id))];
}

/** Whether the app with this DID, or another it has had, is the one of SLOTS `key` names. */
const isSlot = (key: string, did: string | undefined): boolean => did !== undefined && firstPartyDids(SLOTS[key]!).includes(did);
export const isBrowseApp = (did: string | undefined): boolean => isSlot("browse", did);
/**
 * Whether the app with this DID may list every file (alto.files.all) and open one in its app: Files and Browse. It holds
 * none of them, so removing it touches none, which its removal says.
 */
export const mayListFiles = (did: string | undefined): boolean => isBrowseApp(did) || isSlot("files", did);

/**
 * Chat, the app that is everyone's assistant until they pick another (assistant.ts): added by its first open, as Browse is.
 * The one switch between it and Alto's own chat in the shell (components/AltoChat.tsx, pages/DevChat.tsx): undefined, and
 * that chat is there as it was. Set, it is in FOR_EVERYONE and in the catalog too, and the privacy policy says where each of
 * the two keeps conversations (explore/legal/privacy.md). Unlisted, it is still offered to the App Store's members.
 */
export const CHAT_ENTRY: (typeof BROWSE_ENTRY) | undefined = undefined;
