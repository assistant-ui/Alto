import { Add01Icon, AudioWave01Icon, DashboardCircleIcon, Home01Icon, Menu02Icon, SmileIcon } from "@hugeicons/core-free-icons";
import { AskBar, IconButton, Suggestions, TabBar } from "alto-ui/kit";
import { GithubLogo, GmailLogo } from "alto-ui/kit/logos";
import { useState } from "react";

const OFFERS = [
  { id: "flight", icon: GmailLogo, title: "Your flight now leaves at 14:20", about: "Move the taxi to noon?" },
  { id: "review", icon: GithubLogo, title: "A review is waiting for you", about: "Ben asked on Monday" },
];

export default function Home() {
  const [offers, setOffers] = useState(OFFERS);
  const [place, setPlace] = useState<"home" | "you" | "apps">("home");
  return (
    <div style={{ display: "grid", gridTemplateRows: "auto 1fr auto auto", gap: 12, width: "min(375px, 100%)", height: 640, padding: "16px 16px 8px", borderRadius: 32, background: "var(--ground)", boxShadow: "var(--shadow-card)" }}>
      <header style={{ display: "flex", justifyContent: "space-between" }}>
        <div className="pill"><IconButton icon={Menu02Icon} label="Menu" /></div>
        <div className="pill"><IconButton icon={AudioWave01Icon} label="Speak" /></div>
      </header>
      <main style={{ display: "grid", alignContent: "center", gap: 20 }}>
        <h2 style={{ font: "400 18px/26px var(--font)", textAlign: "center" }}>
          Good evening, Ana
          <br />
          <span style={{ color: "var(--ink-2)" }}>What can I help you with?</span>
        </h2>
        {offers.length > 0 && <Suggestions items={offers} onOpen={() => {}} onDismiss={(id) => setOffers(offers.filter((o) => o.id !== id))} />}
      </main>
      <AskBar add={<IconButton icon={Add01Icon} label="Add" size={20} />} onSend={() => {}} onSpeak={() => {}} />
      <TabBar plain label="Places" value={place} tabs={[{ value: "home", label: "Home", icon: Home01Icon }, { value: "you", label: "You", icon: SmileIcon }, { value: "apps", label: "Apps", icon: DashboardCircleIcon }]} onChange={setPlace} />
    </div>
  );
}
