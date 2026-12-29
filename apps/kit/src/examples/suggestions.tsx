import { Suggestions } from "alto-ui/kit";
import { GithubLogo, GmailLogo, GoogleCalendarLogo } from "alto-ui/kit/logos";
import { useState } from "react";

const OFFERS = [
  { id: "flight", icon: GmailLogo, title: "Your flight now leaves at 14:20", about: "Move the taxi to noon?" },
  { id: "review", icon: GithubLogo, title: "A review is waiting for you", about: "Ben asked on Monday" },
  { id: "clash", icon: GoogleCalendarLogo, title: "Thursday has two meetings at ten", about: "Move the design review to two?" },
];

export default function Offers() {
  const [offers, setOffers] = useState(OFFERS);
  return (
    <div style={{ width: "min(340px, 100%)" }}>
      {offers.length ? (
        <Suggestions items={offers} onOpen={() => {}} onDismiss={(id) => setOffers(offers.filter((o) => o.id !== id))} />
      ) : (
        <div style={{ display: "grid", justifyItems: "center" }}>
          <button type="button" className="outline-btn" onClick={() => setOffers(OFFERS)}>Show them again</button>
        </div>
      )}
    </div>
  );
}
