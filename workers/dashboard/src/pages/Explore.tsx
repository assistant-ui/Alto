// Explore, the privacy policy and the terms as pages of the shell, under its bars and beside its sidebar: the landing
// page's own code draws them (workers/dashboard/explore/Explore.tsx), in the landing page's own styles. Those are its
// files as they are, each kept inside this page's element (explore/scoped-css.ts), so they look here as they do there
// and restyle nothing else of the shell. The design system's dialogs over the page (search, cookies) go in this element
// too (data-ds-root, explore/ds/index.ts).
import "../../explore/in-shell.css";
import "../../explore/ds/tokens.css?scoped";
import "../../explore/ds/bundle.css?scoped";
import "../../explore/explore.css?scoped";
import "../../../../apps/examples/gallery/diagram.css?scoped";
import "../../explore/dark.css?scoped";
import { useEffect, useSyncExternalStore } from "react";
import { useNavigate } from "react-router";
import { Explore as LandingPage } from "../../explore/Explore";
import type { Page } from "../../explore/pages";
import { useAccount } from "../lib/cloud";
import { onThemeChanged, setTheme, shellScheme } from "../lib/theme";

export function Explore({ page }: { page: Page }) {
  const navigate = useNavigate();
  const member = useAccount().status === "signed-in";
  const dark = useSyncExternalStore(onThemeChanged, shellScheme) === "dark";
  // Each of the three starts at its top: the shell's page is what scrolls.
  useEffect(() => void document.querySelector(".main")?.scrollTo(0, 0), [page]);
  return (
    // The landing page says of its document that it scrolls and is as tall as the window: here the shell's page scrolls, and this fills it.
    // Its ground runs up under the shell's bars, which float over the page. Each with !, as the page's own styles are outside a layer and would win.
    <div className="explore-page flex-1 min-w-0 box-border! min-h-[calc(100%_+_var(--header-h))]! overflow-visible! -mt-[var(--header-h)]! pt-[var(--header-h)]!" data-ds-root data-theme={dark ? "dark" : "light"}>
      <LandingPage shell={{ page, member, dark, setDark: (on) => setTheme(on ? "dark" : "light"), go: (path) => void navigate(path) }} />
    </div>
  );
}
