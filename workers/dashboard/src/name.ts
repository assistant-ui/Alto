// Product name lives here so a rename is one edit.
export const PRODUCT_NAME = "Alto";
/** Alto's own version, as in package.json and the PWA manifest. */
export const PRODUCT_VERSION = "0.0.1";
/** What the one store is called, everywhere it is named: the sidebar, Home, search, Browse and its own page (explore/), in every language. */
export const STORE_NAME = "Explore";
/** The examples gallery, the store's "Alto examples" (Mint store assistant-ui), opened by its DID; its Docs are
 * Alto's docs, a page at #/<slug>. */
export const EXAMPLES_APP = "/a/did:web:appos.assistant-ui.workers.dev:mint:assistant-ui:examples";
/** Alto's docs, readable signed out: Explore's Docs tab (explore/Explore.tsx); agents read them from /llms.txt. */
export const DOCS = "/explore#docs";
/** Whether Alto's repository is open: on, the links to SOURCE show (Help, and the foot of Explore). Turn it on with the repository. */
export const SOURCE_OPEN: boolean = false;
export const SOURCE = "https://github.com/assistant-ui/alto";
/** What Alto offers agents, in the docs: What is Alto. */
export const AGENTS_DOCS = `${DOCS}/what-is-alto`;
