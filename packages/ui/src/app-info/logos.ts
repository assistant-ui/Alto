// The logos of the packages apps are built with, from their makers' own sites and repositories, each as a small tile
// (logos/). One with none of its own has its maker's; a maker who is one person has none.
import altoMark from "../../../../workers/dashboard/public/icons/icon.svg";
import assistantUi from "./logos/assistant-ui.png";
import cure53 from "./logos/cure53.png";
import cva from "./logos/cva.png";
import hugeicons from "./logos/hugeicons.png";
import isomorphicGit from "./logos/isomorphic-git.png";
import katex from "./logos/katex.png";
import lexical from "./logos/lexical.png";
import lucide from "./logos/lucide.png";
import marked from "./logos/marked.png";
import motion from "./logos/motion.png";
import nodeca from "./logos/nodeca.png";
import pdfjs from "./logos/pdfjs.png";
import pithings from "./logos/pithings.png";
import radix from "./logos/radix.png";
import react from "./logos/react.png";
import rocicorp from "./logos/rocicorp.png";
import uiSdk from "./logos/ui-sdk.png";
import vercel from "./logos/vercel.png";
import zod from "./logos/zod.png";

/** By a package's scope or its whole name. */
const LOGOS: Readonly<Record<string, string>> = {
  "@ai-sdk": vercel,
  "@alto-os": altoMark,
  "@assistant-ui": assistantUi,
  "@hugeicons": hugeicons,
  "@lexical": lexical,
  "@radix-ui": radix,
  "@ui-sdk": uiSdk,
  ai: vercel,
  "alto-ui": altoMark,
  "class-variance-authority": cva,
  diagrammatic: assistantUi,
  dompurify: cure53,
  "fractional-indexing": rocicorp,
  "isomorphic-git": isomorphicGit,
  "just-bash": vercel,
  katex,
  lexical,
  "lucide-react": lucide,
  marked,
  motion,
  pako: nodeca,
  "pdfjs-dist": pdfjs,
  "radix-ui": radix,
  react,
  "react-dom": react,
  statewire: assistantUi,
  unkernel: pithings,
  zod,
};
export const logoOf = (name: string): string | undefined => {
  const key = name.startsWith("@") ? name.split("/")[0]! : name;
  return Object.hasOwn(LOGOS, key) ? LOGOS[key] : undefined;
};
