import { useEffect, useState } from "react";
import { AppOSApp } from "@assistant-ui/appos-host/react";
import type { ErrorReport } from "@assistant-ui/appos-host/server";

const REPORTS = "/api/reports";

// forwardErrors sends the app's error reports to your server, batched; onLog has the app's console as it happens.
export default function Host() {
  const [log, setLog] = useState<string[]>([]);
  const received = useReceived();
  return (
    <>
      <AppOSApp
        src="/apps/error-reports.wbn"
        forwardErrors={REPORTS}
        onLog={({ level, text }) => setLog((lines) => [...lines.slice(-30), `${level}: ${text}`])}
        style={{ flex: 1 }}
      />
      <div className="panel">
        <strong>Console</strong>
        <pre>{log.join("\n") || "Nothing yet."}</pre>
        <strong>Reports the server received</strong> <span className="muted">(about 5 s after an error)</span>
        <pre>{received.map((r) => `${r.code} ×${r.count}: ${r.message}`).join("\n") || "None yet."}</pre>
      </div>
    </>
  );
}

/** What api/reports.ts has received, polled for this example page. */
function useReceived(): ErrorReport[] {
  const [received, setReceived] = useState<ErrorReport[]>([]);
  useEffect(() => {
    const poll = () =>
      fetch(REPORTS)
        .then((res) => (res.ok ? res.json() : []))
        .then(setReceived, () => {});
    poll();
    const timer = setInterval(poll, 2000);
    return () => clearInterval(timer);
  }, []);
  return received;
}
