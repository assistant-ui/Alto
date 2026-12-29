import { StripeList } from "alto-ui/kit";
import { ClaudeIconLogo, GeminiLogo, MetaLogo, OpenaiLogo } from "alto-ui/kit/logos";

export default function Models() {
  return (
    <div style={{ width: "min(300px, 100%)" }}>
      <StripeList
        title="Models"
        items={[
          { name: "Claude", icon: ClaudeIconLogo, value: 7, color: "#d97757" },
          { name: "GPT", icon: OpenaiLogo, value: 9 },
          { name: "Meta", icon: MetaLogo, value: 4, color: "#1d7ff2" },
          { name: "Gemini", icon: GeminiLogo, value: 6, color: "#d6409f" },
        ]}
      />
    </div>
  );
}
