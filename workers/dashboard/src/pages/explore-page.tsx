// Explore, the docs, the privacy policy and the terms as pages of the shell, under its bars and beside its sidebar: the landing
// page's own code draws them, in the landing page's own styles. Those are its
// files as they are, each kept inside this page's element, so they look here as they do there
// and restyle nothing else of the shell. The design system's dialogs over the page (search, cookies) go in this element
// too (data-ds-root).
import "../../explore/in-shell.css";
import "../../explore/ds/tokens.css?scoped";
import "../../explore/ds/bundle.css?scoped";
import "../../explore/explore.css?scoped";
import "../../explore/docs.css?scoped";
import "../../../../apps/examples/gallery/diagram.css?scoped";
import "../../explore/dark.css?scoped";
import { useEffect, useLayoutEffect, useRef, useSyncExternalStore } from "react";
import { keepPlaces, type Places } from "alto-ui/places";
import { useLocation, useNavigate, useNavigationType } from "react-router";
import { Explore as LandingPage, type InShell } from "../../explore/explore";
import { openingScroll } from "../../explore/first-doc";
import { PlacesHere } from "../../explore/places";
import { shown } from "../platform/telemetry/timing-watch";
import { onThemeChanged, setTheme, shellScheme } from "../shell/theme";

// Docs use the shared page directly. Only the store needs the person's apps, menus and install actions.
export function ExplorePage({ catalog }: { catalog?: InShell }) {
  const { pathname: path } = useLocation();
  useEffect(() => shown(path), [path]);
  const navigate = useNavigate();
  const fromLink = useNavigationType() === "PUSH";
  const dark = useSyncExternalStore(onThemeChanged, shellScheme) === "dark";
  // Each of them starts at its top, but at a heading its link names, or on the way back where it was left: the shell's page is what scrolls. Drawn for its tab's picture it is in no page.
  const root = useRef<HTMLDivElement>(null);
  const opening = useRef(openingScroll());
  const places = useRef<Places>(null);
  useLayoutEffect(() => {
    const main = root.current?.closest(".main");
    if (!main) return;
    const kept = (places.current = keepPlaces({ key: "alto:explore-places", page: () => location.pathname, scroller: main }));
    return () => {
      places.current = null;
      kept.stop();
    };
  }, []);
  useLayoutEffect(() => {
    if (!places.current?.goToPlace() && !location.hash) root.current?.closest(".main")?.scrollTo({ top: opening.current, behavior: "instant" });
    opening.current = 0;
  }, [path]);
  // Mirror the shell's padding so the page covers the header and the phone's safe area as it scrolls.
  return (
    <div
      ref={root}
      className="explore-page flex-1 self-start min-w-0 box-content! min-h-full! overflow-visible! -mt-[var(--header-h)]! pt-[var(--header-h)]! -mb-[var(--safe-bottom)]! pb-[var(--safe-bottom)]!"
      data-ds-root
      data-theme={dark ? "dark" : "light"}
    >
      <PlacesHere value={places}>
        <LandingPage
          shell={{ path, fromLink, dark, setDark: (on) => setTheme(on ? "dark" : "light"), go: (to, replace) => void navigate(to, { replace }) }}
          catalog={catalog}
        />
      </PlacesHere>
    </div>
  );
}
