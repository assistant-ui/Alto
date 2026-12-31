import { useState } from "react";
import { unstable_tool as tool, type Services } from "@alto-os/shell";
import { AltoApp } from "@alto-os/shell/react";
import * as z from "zod";

const src = "/apps/screens.wbn";
const drafts = [
  { id: "proof", to: "Maya", subject: "Approve the print proof", body: "The cover looks good. Let’s go ahead with the first run." },
  { id: "visit", to: "Sam", subject: "Friday’s studio visit", body: "Could you come by at ten? I’ll meet you downstairs." },
];

const requestSchema = z.strictObject({ screen: z.string(), input: z.json() });

type ScreenProps = {
  title: string;
  request: z.infer<typeof requestSchema>;
  tools?: Services["unstable_tools"];
};

// One request per frame. Only the host can supply tools.
function Screen({ title, request, tools }: ScreenProps) {
  const readScreen = tool({ outputSchema: requestSchema, execute: () => request });
  return (
    <section style={{ minWidth: 0 }}>
      <AltoApp src={src} title={title} services={{ unstable_tools: { ...tools, readScreen } }} style={{ height: "19rem" }} />
      <details style={{ paddingInline: 16 }}>
        <summary style={{ cursor: "pointer", lineHeight: "44px" }}>View {request.screen} request</summary>
        <pre style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{JSON.stringify(request, null, 2)}</pre>
      </details>
    </section>
  );
}

const views = ["Inbox", "Saved drafts", "Full Mail app"] as const;

export default function Host() {
  const [view, setView] = useState<(typeof views)[number]>("Inbox");
  const [saved, setSaved] = useState(drafts);
  const summaries = saved.map(({ id, subject, body }) => ({ id, subject, preview: body.slice(0, 120) }));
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
          {drafts.map(({ id, ...draft }) => {
            // The editor returns text. It cannot choose the draft to change.
            const saveDraft = tool({
              needsPress: true,
              inputSchema: z.strictObject({ body: z.string().max(2000) }),
              execute({ body }) {
                setSaved((all) => all.map((d) => (d.id === id ? { ...d, body } : d)));
              },
            });
            return <Screen key={id} title={`Draft for ${draft.to}`} request={{ screen: "Compose", input: draft }} tools={{ saveDraft }} />;
          })}
        </div>
      </div>
      {view === "Saved drafts" && (
        <div style={{ overflow: "auto" }}>
          <Screen title="Saved drafts" request={{ screen: "EmailList", input: summaries }} />
        </div>
      )}
      <AltoApp src={src} title="Mail" style={{ flex: 1, display: view === "Full Mail app" ? "block" : "none" }} />
    </>
  );
}
