import { useEffect, useState, type ComponentType } from "react";
import { Link } from "react-router";
import { closeTab } from "./tabs";
import { NEW_TAB_ID, isStartId } from "./tab-ids";
import { ErrorBoundary, GONE, IfGone, errorText } from "../../components/error-boundary";
import { download, useDownload, type Download } from "../../../explore/reader-load";
import { ghostButton } from "../../components/button";
import { appMessage, activeLook, appPane } from "../../components/looks";
import { firstPicture } from "../route-scripts";
import { AppPane, type PaneProps } from "./app-pane";

// Read a warm pane on the first render. A new Suspense boundary can delay it even after the import resolves.
function pane(load: () => Promise<ComponentType<PaneProps>>) {
  let code: Download<ComponentType<PaneProps>> | undefined;
  return () => {
    if (!code || (code.result && "error" in code.result)) code = download(load());
    return code;
  };
}

const loadStartPane = pane(() => import("../../apps/start/start-pane").then((m) => m.StartPane));
const loadNewTabPane = pane(() => import("./new-tab-pane").then((m) => m.NewTabPane));

/** One tab's pane; one that fails to render says so in its place, and the rest of the shell runs on. */
export function TabPane(props: PaneProps) {
  const { id, active, side } = props;
  return (
    <ErrorBoundary
      fallback={(error, reset) => (
        <div className={`${appPane}${active ? ` ${activeLook}` : ""}${side ? " side" : ""}`} data-app-id={id} inert={!active}>
          <div className={appMessage} role="alert">
            <h2>This tab stopped</h2>
            <IfGone error={error} gone={GONE}>
              <p>{errorText(error)}</p>
              <button onClick={reset}>Open again</button>
            </IfGone>
            <Link className={ghostButton} to="/" onClick={() => closeTab(id)}>
              Close tab
            </Link>
          </div>
        </div>
      )}
    >
      <Pane {...props} />
    </ErrorBoundary>
  );
}

function Pane(props: PaneProps) {
  const [code] = useState(() => props.id === NEW_TAB_ID ? loadNewTabPane() : isStartId(props.id) ? loadStartPane() : undefined);
  const Ready = useDownload(code);
  // A pane of the shell's own has drawn. An app's says so itself, once its frame shows.
  const drawn = !!Ready && props.active && !props.side;
  useEffect(() => {
    if (drawn) firstPicture("file");
  }, [drawn]);
  if (!code) return <AppPane {...props} />;
  return Ready ? <Ready {...props} /> : null;
}
