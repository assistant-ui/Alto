// An app's first page: its own once its file is open, and until then its frame around why not, with the way to try again.
import type { LiveWorker } from "@alto-os/sdk";
import type { Button } from "alto-ui";
import type { ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { openAppFile, tryAgain, type Opened } from "./open-file";

/**
 * openAppFile, drawn into #root. `failed` frames `why`: the problem and, where it may work, Try again, which is `kit`'s
 * button for the apps drawn with alto-ui: its class is written in the app, whose Tailwind doesn't read this folder.
 */
export function showApp(
  kind: string,
  missing: string | undefined,
  opened: (worker: LiveWorker) => ReactNode,
  failed: (why: ReactNode) => ReactNode,
  kit?: { Button: typeof Button; className: string },
) {
  showOpened(openAppFile(kind, missing), opened, failed, kit);
}

/** showApp for an app that asks Alto for its file itself, from its own first answer. */
export function showOpened(
  first: Promise<Opened>,
  opened: (worker: LiveWorker) => ReactNode,
  failed: (why: ReactNode) => ReactNode,
  kit?: { Button: typeof Button; className: string },
) {
  void first.then((answer) => {
    const root = createRoot(document.getElementById("root")!);
    const show = ({ worker, problem, retry }: Opened) => {
      if (worker) return root.render(opened(worker));
      const again = retry && tryAgain(retry, show);
      root.render(
        failed(
          <>
            <p>{problem}</p>
            {again &&
              (kit ? (
                <kit.Button variant="secondary" className={kit.className} onClick={again}>Try again</kit.Button>
              ) : (
                <button type="button" className="outline-btn" onClick={again}>Try again</button>
              ))}
          </>,
        ),
      );
    };
    show(answer);
  });
}
