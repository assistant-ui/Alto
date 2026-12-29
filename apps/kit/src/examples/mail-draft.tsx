import { AppName, Layers, MailDraft, PromptBox } from "alto-ui/kit";
import { HubspotLogo, LinkedinLogo } from "alto-ui/kit/logos";

export default function Outreach() {
  return (
    <Layers
      front={
        <PromptBox onSend={() => {}} onSpeak={() => {}}>
          Find who to write to in our <AppName icon={HubspotLogo} color="#e8562a">HubSpot</AppName> leads with <AppName icon={LinkedinLogo} color="#0a66c2">LinkedIn</AppName>, then draft an email to each.
        </PromptBox>
      }
    >
      <MailDraft to="Bo Lind" subject="More selling time for Northstar" onSend={() => {}}>
        <p>Hi Bo,</p>
        <p>SalesBridge can handle Northstar's research and follow-ups, so your team has more time to sell.</p>
        <p>Worth 15 minutes next week?</p>
        <p>Ana · SalesBridge</p>
      </MailDraft>
    </Layers>
  );
}
