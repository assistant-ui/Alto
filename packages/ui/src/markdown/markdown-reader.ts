// Reads a text for Markdown: the same steps as react-markdown's on the page, up to the tree it draws.
import remarkCjkFriendly from "remark-cjk-friendly/parseOnly";
import remarkGfm from "remark-gfm";
import remarkParse from "remark-parse";
import remarkRehype from "remark-rehype";
import { unified } from "unified";
import { bareAddresses } from "./bare-address";
import { addressed, bounded, defined } from "./markdown-limits";

const reader = (message: boolean) =>
  unified().use(remarkParse).use(remarkGfm, { singleTilde: false }).use(remarkCjkFriendly).use(message ? [defined] : []).use(bareAddresses).use(addressed).use(remarkRehype, { allowDangerousHtml: true }).use(bounded).freeze();
const [file, message] = [reader(false), reader(true)];
/** `message`: `text` is one, not a file (defined). */
export interface Ask {
  text: string;
  message?: boolean;
}
export const readMarkdown = (ask: Ask) => {
  const by = ask.message ? message : file;
  return by.runSync(by.parse(ask.text), ask.text);
};
