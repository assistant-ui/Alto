import { AppName, Avatar, Layers, ListRow, PromptBox, Segments, SiteFrame, Stat } from "alto-ui/kit";
import { Chart } from "alto-ui/kit/chart";
import { GoogleSheetsLogo, PosthogLogo } from "alto-ui/kit/logos";
import { Line } from "diagrammatic";
import { useState } from "react";

const DAYS = ["Sep 1", "Sep 7", "Sep 14", "Sep 21", "Sep 28"];
const SERIES = [
  { name: "This year", data: [28, 36, 47, 61, 68] },
  { name: "Last year", data: [22, 26, 31, 34, 36] },
];
const PAGES = ["Overview", "Adoption", "Features"] as const;

export default function Dashboard() {
  const [page, setPage] = useState<(typeof PAGES)[number]>("Overview");
  return (
    <Layers
      front={
        <>
          <div style={{ padding: "4px 14px", borderRadius: 16, background: "var(--surface)" }}>
            <ListRow title="product_performance.xlsx" about="Spreadsheet" icon={GoogleSheetsLogo} />
          </div>
          <PromptBox onSend={() => {}} onSpeak={() => {}}>
            Use our <AppName icon={PosthogLogo} color="#c77d00">PostHog</AppName> data to build a dashboard of adoption, use, and where people get stuck.
          </PromptBox>
        </>
      }
    >
      <SiteFrame address="pulse.example.com">
        <div style={{ display: "grid", gap: 20, padding: 18 }}>
          <header style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 12 }}>
            <strong style={{ fontWeight: 500 }}>Pulse</strong>
            <div style={{ flex: "0 1 280px" }}>
              <Segments label="Page" value={page} options={PAGES.map((value) => ({ value, label: value }))} onChange={setPage} />
            </div>
            <span style={{ marginInlineStart: "auto" }}>
              <Avatar name="Ana Sousa" size={24} />
            </span>
          </header>
          <h2 style={{ fontSize: 22, fontWeight: 400, letterSpacing: -0.3 }}>Product momentum</h2>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 16 }}>
            <Stat label="Adoption" value="68%" change="18%" />
            <Stat label="Use" value="54%" change="26%" />
            <Stat label="Drop-off" value="12%" change="4%" up={false} good />
          </div>
          <Chart tip={(i, name) => DAYS[i] && `${name}, ${DAYS[i]}: ${SERIES.find((s) => s.name === name)?.data[i]}%`}>
            {(width) => <Line title="Adoption over time" labels={DAYS} series={SERIES} width={width} height={240} yTicks={3} />}
          </Chart>
        </div>
      </SiteFrame>
    </Layers>
  );
}
