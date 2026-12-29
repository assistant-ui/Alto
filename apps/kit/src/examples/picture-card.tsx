import { Globe02Icon } from "@hugeicons/core-free-icons";
import { PictureCard, PictureRows, PictureStack, PictureTiles } from "alto-ui/kit";
import { DiscordLogo, GoogleDriveLogo, IntercomLogo, NotionLogo, SlackLogo, WhatsappLogo, ZendeskLogo } from "alto-ui/kit/logos";

const open = () => {};

export default function Start() {
  return (
    <div style={{ display: "grid", gap: 12, width: "min(440px, 100%)" }}>
      <PictureCard title="Connect a channel" about="Slack, Zendesk or Intercom." bg="sky" picture={<PictureTiles icons={[DiscordLogo, ZendeskLogo, SlackLogo, IntercomLogo, WhatsappLogo]} />} onClick={open} />
      <PictureCard
        title="Knowledge base"
        about="Upload docs and trusted sources."
        bg="ember"
        picture={<PictureRows rows={[{ icon: GoogleDriveLogo, label: "Returns policy" }, { icon: NotionLogo, label: "Support playbook" }, { icon: Globe02Icon, label: "help.example.com" }]} />}
        onClick={open}
      />
      <PictureCard
        title="Review your inbox"
        about="Look over drafts before they're sent."
        bg="lagoon"
        picture={<PictureStack messages={[{ name: "James", text: "Agent: How are you?" }, { name: "Lidia", text: "Wait a moment" }, { name: "Ana", text: "Agent is replying..." }]} />}
        onClick={open}
      />
    </div>
  );
}
