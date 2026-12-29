// The Alto design system, as its export gives it: tokens.css, bundle.css, bundle.js and types.d.ts (index.d.ts there).
// Changes to bundle.js: its global is window.Alto (the export names it window.appOS), `inert` is a boolean, as React 19 reads it (the original passes "" for true), and the
// icon set gains sun-03 and moon-02 for the theme button, and the SearchDialog has a search glyph before its field and, given `preview`, a second side that shows
// the active item (CommandPalette's `icon` and `preview`; bundle.css .hs-palette-split), and its dialogs over the page (search, cookies) go in the element marked
// data-ds-root where there is one, not <body>: in Alto's shell that is Explore's own (../../src/pages/explore.tsx), whose styles reach no further. Its dark colours are the page's own (../dark.css).
// Its styles (tokens.css, bundle.css) are imported by the page that uses it: ../main.tsx as they are, the shell's page scoped to itself.
import "./react-global";
import "./bundle.js";

type DS = typeof import("./types");
const ds = (window as unknown as { Alto: DS }).Alto;
export const { NavBar, Footer, Button, Icon, IconSwap, IconButton, ListRow, Tooltip, Tabs, CodeBlock, AppExample, SegmentedControl, Message, SearchDialog, SearchField, Kbd } = ds;
