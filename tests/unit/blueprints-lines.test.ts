// Blueprints' page numbers what it draws by the lines of the text (AUI-530), so a selection is quoted by its lines in
// the Board's composer at the foot (page.tsx reportSelection): a blueprint read whole by its source's lines, each block
// with the lines it spans; a diff by its new text's, a removed line at the place it left.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { render } from "../../apps/blueprints/src/markdown";
import { DiffView } from "../../apps/blueprints/src/diffview";
import { unified } from "../../apps/blueprints/backend/src/diff";

/** Each numbered element's lines, in order: "first-last". */
const lines = (html: string) => [...html.matchAll(/data-line="(\d+)"(?: data-last="(\d+)")?/g)].map((m) => (m[2] ? `${m[1]}-${m[2]}` : m[1]));

describe("a blueprint read whole", () => {
  it("numbers each block by the lines it spans; the title isn't drawn", () => {
    const text = ["# Writing", "", "Say it once.", "Then stop.", "", "## Lists", "- one", "  more", "- two", "", "```", "code", "```", "", "> quoted", "> on", "", "Constraint: Keep it short. Source: Simon"].join("\n");
    expect(lines(renderToStaticMarkup(render(text) as never))).toEqual(["3-4", "6-6", "7-8", "9-9", "11-13", "15-16", "18-18"]);
  });
});

describe("a diff", () => {
  it("numbers each row by its line in the new text; a removed one by the line after it", () => {
    const html = renderToStaticMarkup(createElement(DiffView, { unified: unified("a\nb\nc\n", "a\nB\nc\nd\n") }));
    expect(lines(html)).toEqual(["1", "2", "2", "3", "4"]);
  });
});
