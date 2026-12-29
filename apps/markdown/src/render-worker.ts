import { settling } from "alto-ui/markdown-settled";
import { answers } from "alto-ui/within";
import { render } from "./render";

answers((text: string) => {
  const html = render(text);
  return html === undefined ? undefined : settling()(html);
});
