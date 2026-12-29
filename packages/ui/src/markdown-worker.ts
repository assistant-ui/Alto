// Reads a long text for markdown.tsx: the same steps as react-markdown's on the page, up to the tree it draws.
import remarkGfm from "remark-gfm";
import remarkParse from "remark-parse";
import remarkRehype from "remark-rehype";
import { unified } from "unified";
import { addressed, bounded } from "./markdown-limits";
import { answers } from "./within";

const reader = unified().use(remarkParse).use(remarkGfm).use(addressed).use(remarkRehype, { allowDangerousHtml: true }).use(bounded);
answers((text: string) => reader.runSync(reader.parse(text)));
