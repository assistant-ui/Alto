// The Alto design system, as its export gives it: tokens.css, bundle.css, bundle.js and types.d.ts (index.d.ts there).
// Changes to bundle.js: its global is window.Alto (the export names it window.appOS), `inert` is a boolean, as React 19 reads it (the original passes "" for true), ⌘K goes by alto-ui's shortcutKey, and the
// icon set gains sun-03 and moon-02 for the theme button, and the SearchDialog has a search glyph before its field and, given `preview`, a second side that shows
// the active item (CommandPalette's `icon` and `preview`; .hs-palette-split), and its dialogs over the page (search, cookies) go in the element marked
// data-ds-root where there is one, not <body>: in Alto's shell that is Explore's own, whose styles reach no further. Its dark colours are the page's own.
// Of its components, bundle.js, types.d.ts and bundle.css keep the ones named below and what those draw with; the others are cut.
// Its styles (tokens.css, bundle.css) are imported by the page that uses it: the landing page as they are, the shell's page scoped to itself.
import { host } from "./react-global.ts";
import "./bundle.js";

type DS = typeof import("./types");
const ds = (host as unknown as { Alto: DS }).Alto;
export const { NavBar, Footer, Button, Icon, IconSwap, IconButton, ListRow, Tooltip, CodeBlock, SearchDialog, SearchField, Kbd } = ds;
