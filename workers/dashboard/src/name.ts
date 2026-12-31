// Product name lives here so a rename is one edit.
export const PRODUCT_NAME = "Alto";
/** Alto's own version, as in package.json and the PWA manifest. */
export const PRODUCT_VERSION = "0.0.1";
/** What the one store is called, everywhere it is named: the sidebar, Home, search, Browse and its own page (explore/). One of Alto's own places, as Settings, Docs and Trash are: a word like any other, which a browser that translates the page translates everywhere. */
export const STORE_NAME = "Explore";
/** Alto's docs, readable signed out; agents read them from /llms.txt. */
export const DOCS = "/docs";
export const DOCS_NAME = "Docs";
/** Alto's source: under Help, over the docs and at the foot of Explore. */
export const SOURCE = "https://github.com/assistant-ui/alto";
/** Alto's Discord server, by the address the cloud sends on to it, and assistant-ui on X: under Help. */
export const DISCORD = "/discord";
export const X = "https://x.com/assistantui";
/** What Alto's daily AI limits hold, and what the provider bills. */
export const AI_BILLING_DOCS = `${DOCS}/ai-and-voice#control-spending`;
/** The guide opened from Build with agents in a new tab and in Developer. */
export const AGENTS_DOCS = `${DOCS}/build-with-agents`;
/** Alto's video, in the welcome window, at the foot of Explore and under Help, from the bucket alto-downloads (the Worker's siteVideo). */
export const ALTO_VIDEO = "/static/video/welcome-4fb516014492.mp4";
/** Its first picture, in public/static/, and how long it is. Only the picture loads before the press. */
export const ALTO_VIDEO_POSTER = "/static/welcome-960.webp";
export const ALTO_VIDEO_LENGTH = "2:54";
