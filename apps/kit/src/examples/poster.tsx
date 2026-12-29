import { AppName, CardFan, Layers, Poster, PromptBox } from "alto-ui/kit";
import { CanvaLogo, GoogleDriveLogo } from "alto-ui/kit/logos";
import blossom from "./flowers/blossom.jpg";
import blue from "./flowers/blue.jpg";
import hydrangea from "./flowers/hydrangea.jpg";

export default function Campaign() {
  return (
    <Layers
      side="left"
      front={
        <PromptBox onSend={() => {}} onSpeak={() => {}}>
          Use <AppName icon={GoogleDriveLogo} color="#1a73e8">Google Drive</AppName> and <AppName icon={CanvaLogo} color="#00a5ad">Canva</AppName> to build an email campaign with copy and graphics.
        </PromptBox>
      }
    >
      <div style={{ display: "grid", placeItems: "center", padding: "24px 0 40px" }}>
        <CardFan label="Three emails" open width="min(260px, 46cqw)">
          <Poster brand="Fresh Blooms" title="Seasonal picks" image={blossom} foot="See what is in season →" />
          <Poster brand="Fresh Blooms" title="Holiday sale" image={hydrangea} foot="Shop the holiday sale →" />
          <Poster brand="Fresh Blooms" title="Gift a little joy" image={blue} foot="Send some today →" />
        </CardFan>
      </div>
    </Layers>
  );
}
