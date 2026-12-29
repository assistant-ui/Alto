import { Separator } from "alto-ui/kit";

export default function Lines() {
  return (
    <div style={{ display: "grid", gap: 14, justifyItems: "center", width: "min(280px, 100%)" }}>
      <button type="button" className="solid-btn" style={{ width: "100%" }}>Sign in with a passkey</button>
      <Separator>or</Separator>
      <button type="button" className="outline-btn" style={{ width: "100%" }}>Email me a link</button>
      <Separator />
      <div style={{ display: "flex", alignItems: "center", gap: 12, color: "var(--ink-2)", fontSize: 12, lineHeight: "16px" }}>
        Privacy
        <Separator vertical />
        Terms
        <Separator vertical />
        Cookies
      </div>
    </div>
  );
}
