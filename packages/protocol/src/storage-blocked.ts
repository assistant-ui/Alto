/**
 * The browser gives the app's frame no storage at all, so no app opens in it: the boot page's alto:error with this code
 * (workers/sandbox/src/boot.ts), and what the page around the frame shows (packages/shell/src/sandbox-frame.ts). A browser set
 * to block third-party cookies does it where it keeps no storage of its own for a frame inside another site: Firefox with
 * all cross-site cookies blocked, Chrome with its storage partitioning switched off.
 */
export const STORAGE_BLOCKED = "storage-blocked";
export const STORAGE_BLOCKED_MESSAGE =
  "This browser blocks storage for content from another site, and every app runs on a site of its own, so the app can't open here. Allow third-party cookies in the browser's settings, then try again. In Chrome, the eye icon in the address bar allows them for this site.";
