// The shell's menus: the kit's dropdown menu (alto-ui/dropdown-menu, on Radix) in the shell's look, from MenuParts.tsx.
// Its code isn't in the shell's first download: it comes once the shell is idle (loadMenus), or as the first menu opens.
import { createElement, lazy, type ComponentProps } from "react";
import { LazyPart } from "./ErrorBoundary";

type Parts = typeof import("./MenuParts");
let parts: Parts | undefined;
let loading: Promise<Parts> | undefined;

/** Loads the menus' code, once: again after a load that failed. */
export const loadMenus = () =>
  (loading ??= import("./MenuParts").then(
    (m) => (parts = m),
    (e: unknown) => {
      loading = undefined;
      throw e;
    },
  ));

// lazy, which keeps a failed load: LazyPart offers the reload. A promise of our own to `use` would be a new one, and a new request, at every render.
const Loaded = lazy(() => loadMenus().then((m) => ({ default: m.Menu })));

/**
 * A menu, there while it is open: under its `anchor`, the button that opened it, or at a point. What each prop is, and
 * how it closes, is in MenuParts.tsx.
 */
export const Menu = (props: ComponentProps<Parts["Menu"]>) => (
  <LazyPart>
    <Loaded {...props} />
  </LazyPart>
);

// What is in a menu is drawn by it, so its code is here by then.
export const MenuItem = (props: ComponentProps<Parts["MenuItem"]>) => createElement(parts!.MenuItem, props);
export const MenuSub = (props: ComponentProps<Parts["MenuSub"]>) => createElement(parts!.MenuSub, props);
export const MenuWords = (props: ComponentProps<Parts["MenuWords"]>) => createElement(parts!.MenuWords, props);
export const MenuSeparator = () => createElement(parts!.MenuSeparator);
export const MenuLabel = (props: ComponentProps<Parts["MenuLabel"]>) => createElement(parts!.MenuLabel, props);
export const MenuChoices = <T extends string>(props: ComponentProps<typeof import("./MenuParts").MenuChoices<T>>) => createElement(parts!.MenuChoices<T>, props);
