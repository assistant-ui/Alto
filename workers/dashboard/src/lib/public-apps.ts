// The App Store's entries everyone gets, not only its members (who alone may read public/apps/catalog.json): each word
// for word as the catalog lists it, which scripts/app-icons.ts checkCatalog holds them to at build.

/** Draw, which a Home with no apps starts with: its folder is public (workers/dashboard/store.ts). */
export const DRAW_ENTRY = {
  id: "did:web:simonfarshid.com:apps:draw",
  name: "Draw",
  category: "create",
  description: "Shared whiteboards.",
  needs: "sign-in",
  icon: "draw/icon.svg",
  publisher: "simonfarshid.com",
  feed: "draw/updates.json",
  bundle: "draw/draw.swbn",
};
