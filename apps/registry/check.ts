// Refuses a landing with a piece the registry can't serve, or that a server can't render (scripts/pre-push.sh). The deploy
// only warns of one (serve.ts).
import { problems } from "./serve.ts";

const found = await problems();
if (found.length) {
  console.error(`pre-push: Registry serves the kit's pieces to any React project, Next.js too, and these don't work there:\n${found.map((l) => `  ${l}`).join("\n")}\nNothing a server lacks (document, matchMedia, CSS) may be read as a piece loads or renders: read it in an effect or a press, or with useSyncExternalStore and an answer for the server, as useNarrow does (packages/ui/src/kit/overlays/panel.tsx).`);
  process.exit(1);
}
