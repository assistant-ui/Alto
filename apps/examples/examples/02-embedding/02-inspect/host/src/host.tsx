import { useEffect, useState } from "react";
import { loadBundle } from "@assistant-ui/appos-host";
import { AppOSApp } from "@assistant-ui/appos-host/react";

const SRC = "/apps/inspect.wbn";

type Bundle = Awaited<ReturnType<typeof loadBundle>>;

// loadBundle fetches a bundle and checks it as far as the page can, without running it: show what it is first, and
// run it only when the visitor asks.
export default function Host() {
  const [bundle, setBundle] = useState<Bundle>();
  const [error, setError] = useState<string>();
  const [running, setRunning] = useState(false);

  useEffect(() => {
    const abort = new AbortController();
    loadBundle(SRC, abort.signal).then(setBundle, (e: unknown) => {
      if (!abort.signal.aborted) setError(e instanceof Error ? e.message : String(e));
    });
    return () => abort.abort();
  }, []);

  if (running) return <AppOSApp src={SRC} style={{ flex: 1 }} />;
  if (error) return <p className="panel error">{error}</p>;
  if (!bundle) return <p className="panel muted">Checking the bundle…</p>;
  return (
    <div className="panel">
      <div className="toolbar">
        {bundle.icon && <img src={bundle.icon} alt="" width={48} height={48} />}
        <strong>{bundle.name}</strong>
      </div>
      <dl>
        <dt>Identity</dt>
        <dd>{bundle.id}</dd>
        <dt>Signed</dt>
        <dd>{bundle.signed ? "yes: its keys decide what runs" : "no: its URL on this site is its identity"}</dd>
        <dt>Size</dt>
        <dd>{Math.round(bundle.bytes.byteLength / 1024)} KB</dd>
      </dl>
      <button className="primary" onClick={() => setRunning(true)}>
        Open {bundle.name}
      </button>
    </div>
  );
}
