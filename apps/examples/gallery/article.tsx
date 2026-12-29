// Both readers use the same build-time Markdown and interactive examples.
// Explore also decorates code blocks and headings with its controls.
import { lazy, Suspense, useMemo, type ReactNode } from "react";
import { ErrorBoundary } from "../../../workers/dashboard/src/components/error-boundary.tsx";

import { ArrivalsExample } from "./arrivals-example";
import { Tour } from "./tour";
import { CompareExample } from "./compare-example";

const FileFormat = lazy(() => import("./file-format"));

export function ArticleBody({ html, enhance }: { html: string; enhance?: (element: Element, key: number) => ReactNode }) {
  return useMemo(() => {
    const template = document.createElement("template");
    template.innerHTML = html;
    return Array.from(template.content.children, (el, i) => {
      const screen = el.querySelector<HTMLImageElement>(":scope > img[data-tour]:only-child");
      if (screen) return <Tour key={screen.dataset.tour + ":" + i} screen={screen} />;
      if (el.getAttribute("data-example") === "arrivals") return <ArrivalsExample key={i} />;
      if (el.matches('[data-example="update"], [data-example="report"]')) {
        return <CompareExample key={el.getAttribute("data-example") + ":" + i} example={el} />;
      }
      if (el.hasAttribute("data-bundle-example")) {
        return (
          <ErrorBoundary
            key={i}
            fallback={() => (
              <div className="wbn-pending" role="alert">
                This example didn’t open. <button onClick={() => location.reload()}>Reload</button>
              </div>
            )}
          >
            <Suspense fallback={<div className="wbn-pending">Reading hello.wbn…</div>}>
              <FileFormat />
            </Suspense>
          </ErrorBoundary>
        );
      }
      return enhance?.(el, i) ?? <div className="doc-block" key={i} dangerouslySetInnerHTML={{ __html: el.outerHTML }} />;
    });
  }, [html, enhance]);
}
