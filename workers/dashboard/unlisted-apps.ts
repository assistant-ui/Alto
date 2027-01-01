/**
 * Apps the App Store doesn't show: removed from its catalog (public/apps/catalog.json), or tried by a few people who have
 * its link. Explore hides them even from the team, whose list includes apps not yet published (`unpublished`).
 * The dashboard still serves each app's feed, bundle and builds so existing installs and shared file links work.
 * The catalog's DID, feed and bundle paths stay valid even if the display name changes (Inbox became Old Inbox).
 * The release job publishes updates only for apps that still have source in `apps/`, such as Docs.
 */
export const UNLISTED = [
  // Experimental: whoever has its link can add it.
  { id: "did:web:alto-os.com:apps:hiring", name: "Hiring", feed: "hiring/feed.json", bundle: "hiring/hiring.wbn" },
  // The Board before its did:web DID: its last build, 0.0.14, still runs installed. Remove on Jan 12, 2027, with
  // the boot manifest's fallback paths.
  { id: "did:key:z6MktEmoxXEPsrSB5N5F9UiskX3i1iA623mS3u6818AcyUag", name: "Board", feed: "board/updates.json", bundle: "board/board.wbn" },
  // Pages took its place (Dec 26, 2026).
  { id: "did:web:alto-os.com:apps:docs", name: "Docs", feed: "docs/feed.json", bundle: "docs/docs.wbn" },
  { id: "did:web:alto-os.com:apps:indexical", name: "Indexical", feed: "indexical/feed.json", bundle: "indexical/indexical.wbn" },
  // The Inbox of assistant-ui.com took its place (Dec 31, 2026). Its last build says it is closed; its files keep their threads.
  { id: "did:web:alto-os.com:apps:inbox", name: "Old Inbox", feed: "inbox/feed.json", bundle: "inbox/inbox.wbn" },
];

/**
 * Apps whose release was taken back, by their DID: nobody can add one, and its feed lists no build, so a copy that is
 * installed keeps the one it has. The DID document and the key stay, and the app goes on under them: take it off this
 * list before its next release.
 */
export const WITHDRAWN: ReadonlySet<string> = new Set(["did:web:alto-os.com:apps:hiring"]);
