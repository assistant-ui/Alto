/**
 * Apps that were in the App Store's catalog (public/apps/catalog.json) and are offered to nobody new any more. Whoever has
 * one keeps it: its feed, bundle and builds are served as a listed app's are, a link to one of its files
 * opens for anyone, and the release job goes on releasing it. Explore shows it to nobody, the team included, whose list has
 * the apps not published yet (`unpublished`). Each as the catalog had it.
 */
export const UNLISTED = [
  // The Board before its did:web DID: its last build, 0.0.14, still runs installed. Remove on Jan 12, 2027, with
  // the boot manifest's fallback paths.
  { id: "did:key:z6MktEmoxXEPsrSB5N5F9UiskX3i1iA623mS3u6818AcyUag", name: "Board", feed: "board/updates.json", bundle: "board/board.wbn" },
  // Pages took its place (Dec 26, 2026).
  { id: "did:web:alto-os.com:apps:docs", name: "Docs", feed: "docs/feed.json", bundle: "docs/docs.wbn" },
  { id: "did:web:alto-os.com:apps:indexical", name: "Indexical", feed: "indexical/feed.json", bundle: "indexical/indexical.wbn" },
  // The Inbox of assistant-ui.com took its place (Dec 31, 2026). Its last build says it is closed; its files keep their threads.
  { id: "did:web:alto-os.com:apps:inbox", name: "Old Inbox", feed: "inbox/feed.json", bundle: "inbox/inbox.wbn" },
];
