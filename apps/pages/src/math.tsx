// A math block's equation, drawn by KaTeX from the block's LaTeX. A module of its own, with KaTeX and its letters, so
// that a page with no math never loads them: main.tsx asks for it once there is an equation to draw.
import katex from "katex";
import "katex/dist/katex.min.css";
import { useMemo } from "react";

/**
 * `tex`: the LaTeX, with no dollar signs around it. What can't be read is shown as it was written, in red, with what
 * is wrong with it for whoever points at it. It is drawn as someone else's words: nothing in it is trusted to link
 * anywhere or to style the page.
 */
export default function Equation({ tex }: { tex: string }) {
  const html = useMemo(() => katex.renderToString(tex, { displayMode: true, throwOnError: false, strict: "ignore", trust: false, output: "htmlAndMathml" }), [tex]);
  return <div className="equation" dangerouslySetInnerHTML={{ __html: html }} />;
}
