// The appOS design system, as its export gives it: tokens.css, bundle.css, bundle.js and types.d.ts (index.d.ts there).
// Two changes to bundle.js: `inert` is a boolean, as React 19 reads it (the original passes "" for true), and the
// icon set gains sun-03 and moon-02 for the theme button. Its dark colours are the page's own (../dark.css).
import "./react-global";
import "./bundle.js";
import "./tokens.css";
import "./bundle.css";

type DS = typeof import("./types");
const ds = (window as unknown as { appOS: DS }).appOS;
export const { NavBar, Footer, Button, Checkbox, Icon, IconSwap, IconButton, SearchField, Showcase } = ds;
export default ds;
