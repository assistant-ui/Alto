import { useEffect, useState } from "react";
import { AltoApp } from "@alto-os/shell/react";
import { type Outcome, useMail } from "./mail";

const src = "/apps/screens.wbn";
type Reply = ReturnType<typeof useMail>["reply"];

function ReplyEditor({ threadId, reply }: { threadId: string; reply: Reply }) {
  const [task, setTask] = useState<ReturnType<Reply>>();
  const [result, setResult] = useState<Outcome>();
  const [allowSave, setAllowSave] = useState(true);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    const request = reply({ threadId });
    setTask(request);
    setAllowSave(true);
    setResult(undefined);
    void request.result.then((answer) => {
      if (active) setResult(answer);
    });
    return () => {
      active = false;
      request.cancel();
    };
  }, [threadId, reply, attempt]);

  if (!task) return null;
  const { to, page, readOnly } = task;
  const current = !allowSave && readOnly ? readOnly : page;
  return (
    <section style={{ minWidth: 0 }}>
      {result ? (
        <div style={{ padding: 16 }}>
          <p role="status">{result.status === "completed" ? `Saved draft for ${to}` : `Cancelled reply to ${to}`}</p>
          <button type="button" onClick={() => setAttempt((n) => n + 1)}>
            Reply again
          </button>
        </div>
      ) : (
        <AltoApp src={src} title={`Draft for ${to}`} {...current} style={{ height: "19rem" }} />
      )}
      <details style={{ paddingInline: 16 }}>
        <summary style={{ cursor: "pointer", lineHeight: "44px" }}>View reply {result ? "result" : "request"}</summary>
        {!result && readOnly && (
          <label style={{ display: "flex", alignItems: "center", gap: 6, minHeight: 44 }}>
            <input type="checkbox" checked={allowSave} onChange={(event) => setAllowSave(event.target.checked)} />
            Allow saving {to}’s draft
          </label>
        )}
        <pre style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{JSON.stringify(result ?? { threadId }, null, 2)}</pre>
      </details>
    </section>
  );
}

const views = ["Inbox", "Saved drafts", "Full Mail app"] as const;

export default function Host() {
  const [view, setView] = useState<(typeof views)[number]>("Inbox");
  const { reply, threads, list } = useMail();
  return (
    <>
      <div className="toolbar">
        {views.map((name) => (
          <label key={name}>
            <input type="radio" name="view" checked={view === name} onChange={() => setView(name)} />
            {name}
          </label>
        ))}
        <span>Sample drafts only. Nothing is sent.</span>
      </div>
      <div hidden={view !== "Inbox"} style={{ overflow: "auto" }}>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 19rem), 1fr))" }}>
          {threads.map((id) => (
            <ReplyEditor key={id} threadId={id} reply={reply} />
          ))}
        </div>
      </div>
      {view === "Saved drafts" && (
        <div style={{ overflow: "auto" }}>
          <AltoApp src={src} title="Saved drafts" {...list} style={{ height: "19rem" }} />
        </div>
      )}
      <AltoApp src={src} title="Mail" style={{ flex: 1, display: view === "Full Mail app" ? "block" : "none" }} />
    </>
  );
}
