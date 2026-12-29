import { settling } from "alto-ui/markdown-settled";
import { answers } from "alto-ui/within";
import { partsOf } from "./markdown-parts";

answers((text: string) => {
  const settle = settling();
  return partsOf(text).map((p) => (p.kind === "md" ? { ...p, html: settle(p.html) } : p));
});
