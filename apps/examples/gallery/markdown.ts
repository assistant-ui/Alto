// What a person or an agent wrote, as Markdown, for the Prompt and Trajectory tabs: HTML in it shows as text.
import { Marked } from "marked";

const escape = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const marked = new Marked({ renderer: { html: ({ text }) => escape(text) } });

export const markdownHtml = (text: string) => marked.parse(text, { async: false });
