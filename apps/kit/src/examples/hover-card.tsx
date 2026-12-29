import { Avatar, HoverCard } from "alto-ui/kit";

export default function Reviewed() {
  return (
    <p>
      Reviewed by{" "}
      <HoverCard trigger={<a className="hover-link" href="https://example.com/people/ana-ruiz" target="_blank" rel="noopener noreferrer">Ana Ruiz</a>}>
        <div style={{ display: "grid", gridTemplateColumns: "auto 1fr", alignItems: "center", gap: "12px 10px" }}>
          <Avatar name="Ana Ruiz" size={36} />
          <div>
            <strong style={{ fontWeight: 500 }}>Ana Ruiz</strong>
            <p style={{ color: "var(--ink-2)" }}>Design engineer</p>
          </div>
          <p style={{ gridColumn: "1 / -1" }}>Works on payments. Writes about forms and motion.</p>
        </div>
      </HoverCard>{" "}
      on Tuesday.
    </p>
  );
}
