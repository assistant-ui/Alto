import { AppName, PromptBox } from "alto-ui/kit";
import { GithubLogo } from "alto-ui/kit/logos";

export default function Prompt() {
  return (
    <div style={{ width: "min(360px, 100%)" }}>
      <PromptBox onSend={() => {}} onSpeak={() => {}}>
        Fix dropped form submissions, test the fix, and open a <AppName icon={GithubLogo}>GitHub</AppName> PR.
      </PromptBox>
    </div>
  );
}
