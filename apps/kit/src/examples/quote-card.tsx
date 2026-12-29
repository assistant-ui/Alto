import { QuoteCard } from "alto-ui/kit";
import { Orb } from "alto-ui/kit/orb";

export default function Quote() {
  return (
    <QuoteCard quote="Less is more.">
      <Orb seed="aiellie" size={64} radius={32} speed={0.1} />
    </QuoteCard>
  );
}
