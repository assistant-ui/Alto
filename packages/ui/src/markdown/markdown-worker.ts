// Reads a long text for Markdown: the same steps as react-markdown's on the page, up to the tree it draws.
import remarkCjkFriendly from "remark-cjk-friendly/parseOnly";
import remarkGfm from "remark-gfm";
import remarkParse from "remark-parse";
import remarkRehype from "remark-rehype";
import { unified } from "unified";
import { bareAddresses } from "./bare-address";
import { addressed, bounded } from "./markdown-limits";
import { answers } from "./within";

const reader = unified().use(remarkParse).use(remarkGfm, { singleTilde: false }).use(remarkCjkFriendly).use(bareAddresses).use(addressed).use(remarkRehype, { allowDangerousHtml: true }).use(bounded);
answers((text: string) => reader.runSync(reader.parse(text)));
