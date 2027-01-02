// A page of another app in this one, live (alto.embed): the kit's components, say. Alto runs it as a frame of its own
// app, laid over the slot, so this page never holds it, and only a page that app lets others show appears.
import { alto } from "@alto-os/sdk";
import { MODAL } from "alto-ui/kit";
import { useLayoutEffect, useRef } from "react";
import { appPage } from "../shared/doc";
import "./app.css";

/** What floats over the page, which Alto's frame would lie over: it is cut off under these. */
const FLOATS = "[role=menu], [role=dialog], .pop";
/** The bar's foot. */
const BAR = 47;

export function AppPage({ id, text, place }: { id: string; text: string; place: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  const slot = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const page = appPage(text);
    const cut = box.current!.firstElementChild as HTMLElement;
    let was = -1;
    const trim = () => {
      const { top, bottom, left, right, height } = box.current!.getBoundingClientRect();
      let to = BAR;
      if (document.querySelector(MODAL)) to = bottom;
      else
        for (const el of document.querySelectorAll(FLOATS)) {
          const r = el.getBoundingClientRect();
          if (r.height && r.bottom > top && r.top < bottom && r.right > left && r.left < right) to = Math.max(to, r.bottom + 8);
        }
      const next = Math.round(Math.min(height, Math.max(0, to - top)));
      if (next === was) return;
      was = next;
      cut.style.top = `${next}px`;
      slot.current!.style.top = `${-next}px`;
      // The SDK looks where the slot is again when something scrolls.
      cut.dispatchEvent(new Event("scroll"));
    };
    trim();
    const shown = page && alto.embed(slot.current!, page.app, page.path);
    const floats = new MutationObserver(() => requestAnimationFrame(trim));
    floats.observe(document.body, { childList: true, subtree: true });
    addEventListener("scroll", trim, { capture: true, passive: true });
    addEventListener("resize", trim);
    return () => {
      shown?.remove();
      floats.disconnect();
      removeEventListener("scroll", trim, { capture: true });
      removeEventListener("resize", trim);
    };
  }, [text]);
  useLayoutEffect(place);
  // Alto's own apps end with their name: did:web:alto-os.com:apps:kit.
  const name = /^did:web:.*:(\w[\w-]*)$/.exec(appPage(text)?.app ?? "")?.[1]?.replace(/^./, (c) => c.toUpperCase());
  return (
    <div ref={box} className="drawn-app" data-for={id} data-kind="app">
      <div className="app-cut">
        <div ref={slot} className="app-slot" />
        <p className="app-paper">{name ? `A page of ${name}` : "A page of another app"}. Open this page in Alto to see it.</p>
      </div>
    </div>
  );
}
