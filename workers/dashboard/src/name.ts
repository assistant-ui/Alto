// Product name lives here so a rename is one edit.
export const PRODUCT_NAME = "Alto";
/** Alto's own version, as in package.json and the PWA manifest. */
export const PRODUCT_VERSION = "0.0.1";
/** What the one store is called, everywhere it is named: the sidebar, Home, search, Browse and its own page (explore/). One of Alto's own places, as Settings, Docs and Trash are: a word like any other, which a browser that translates the page translates everywhere. */
export const STORE_NAME = "Explore";
/** The examples gallery, the store's "Alto examples" (Mint store assistant-ui), opened by its DID; its Docs are
 * Alto's docs, a page at #/<slug>. */
export const EXAMPLES_APP = "/a/did:web:appos.assistant-ui.workers.dev:mint:assistant-ui:examples";
/** Alto's docs, readable signed out (explore/docs.tsx); agents read them from /llms.txt. */
export const DOCS = "/docs";
export const DOCS_NAME = "Docs";
/** Alto's source: under Help, over the docs and at the foot of Explore. */
export const SOURCE = "https://github.com/assistant-ui/alto";
/** Alto's Discord server, by the address the cloud sends on to it (workers/cloud/integrations/discord.ts), and assistant-ui on X: under Help. */
export const DISCORD = "/discord";
export const X = "https://x.com/assistantui";
/** What Alto's daily AI limits hold, and what the provider bills. */
export const AI_BILLING_DOCS = `${DOCS}/ai-and-voice#control-spending`;
/** The guide opened from Build with agents in a new tab and in Developer. */
export const AGENTS_DOCS = `${DOCS}/build-with-agents`;
/** Alto's video, in the welcome window, first in Explore and under Help, from the bucket alto-downloads (worker.ts siteVideo). */
export const ALTO_VIDEO = "/static/video/welcome-4fb516014492.mp4";
/** Its first picture, in public/static/, and how long it is. Only the picture loads before the press. */
export const ALTO_VIDEO_POSTER = "/static/welcome-960.webp";
export const ALTO_VIDEO_LENGTH = "2:54";
