import { useState } from "react";
import type { Services } from "@alto-os/shell";
import { AltoApp } from "@alto-os/shell/react";
import { useMail } from "./mail";
import { screen } from "./screen";

const src = "/apps/screens.wbn";

function Screen<T extends NonNullable<Services["unstable_tools"]>>({
  title,
  request,
  actions,
  allow,
}: {
  title: string;
  request: { screen: string; input: unknown };
  actions?: T;
  allow?: readonly (keyof NoInfer<T> & string)[];
}) {
  return (
    <section style={{ minWidth: 0 }}>
      <AltoApp src={src} title={title} {...screen(request, actions, allow)} style={{ height: "19rem" }} />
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
  const { editors, summaries } = useMail();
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
          {editors.map(({ id, input, actions }) => (
            <Screen key={id} title={`Draft for ${input.to}`} request={{ screen: "Compose", input }} actions={actions} allow={["saveDraft"]} />
          ))}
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
