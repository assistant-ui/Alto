import type { ReactNode } from "react";

// Both entry points import this before React replaces the initial page. The reader can use
// this one article immediately, while search and other pages still load whole chapters.
let initial = typeof document === "undefined" ? null : document.querySelector<HTMLElement>("#root article.ex-static");
function article() {
  const body = initial?.querySelector<HTMLElement>("[data-doc-body]");
  if (body?.dataset.docBody) return { slug: body.dataset.docBody, html: body.innerHTML };
}
export const firstDoc = article();

const path = initial && location.pathname;
// The first scroll container disappears when React creates the shell. From then on .main scrolls.
const firstTop = initial?.parentElement?.scrollTop ?? 0;

export function openingScroll() {
  if (!initial || location.pathname !== path) return 0;
  return initial.closest(".main")?.scrollTop ?? firstTop;
}

export function readerReady() {
  initial = null;
}

// Keep the rendered page in place through both lazy imports (Explore in the shell, then the reader).
export function OpeningDoc({ children }: { children: ReactNode }) {
  if (!initial || path !== location.pathname) return children;
  return (
    <div
      className="explore-page ex-opening"
      data-ds-root=""
      data-theme={document.documentElement.dataset.theme}
      ref={(el) => {
        if (!el || !initial || el.contains(initial)) return;
        const top = openingScroll();
        el.append(initial);
        if (top) el.closest(".main")?.scrollTo({ top, behavior: "instant" });
      }}
    />
  );
}
