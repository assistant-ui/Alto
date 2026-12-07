import { describe, expect, it } from "vitest";
import { add, docWith } from "./fixtures";
import { exportBounds, exportSvg, sceneSvg } from "../../../apps/frame/src/model/svg";

describe("SVG export", () => {
  const doc = docWith(
    (d) => add(d, "frame", "f", { x: 100, y: 50, width: 200, height: 100, cornerRadius: 8 }),
    (d) => add(d, "rect", "r", { parentId: "f", x: 10, y: 10, width: 20, height: 20, rotation: 45, opacity: 0.5 }),
    (d) => add(d, "text", "t", { parentId: "f", x: 0, y: 0, width: 60, height: 20, content: 'a<b & "c"\nline 2', align: "right" }),
    (d) => add(d, "ellipse", "e", { x: 0, y: 0, width: 10, height: 20, strokes: [{ color: "#ff0000", opacity: 1, width: 4 }] }),
    (d) => add(d, "line", "l", { x: 0, y: 0, width: 30 }),
    (d) => add(d, "path", "p", { width: 10, height: 10, points: [{ x: 0, y: 0, out: { x: 5, y: 0 } }, { x: 10, y: 10 }], closed: true }),
    (d) => add(d, "rect", "hidden", { visible: false }),
  );

  it("exports a frame cropped to its bounds with clipping and children", () => {
    const svg = exportSvg(doc, ["f"]);
    expect(svg).toMatch(/^<svg xmlns="http:\/\/www.w3.org\/2000\/svg" width="200" height="100" viewBox="100 50 200 100">/);
    expect(svg).toContain('<clipPath id="clip-f"><rect width="200" height="100" rx="8"/></clipPath>');
    expect(svg).toContain('<rect width="200" height="100" rx="8" fill="#ffffff"/>');
    expect(svg).toContain('transform="translate(10 10) rotate(45 10 10)" opacity="0.5"');
    expect(svg).toContain('text-anchor="end"');
    expect(svg).toContain("a&#60;b &#38; &#34;c&#34;");
    expect(svg).toContain('<tspan x="60" y="34.8">line 2</tspan>');
    expect(svg?.endsWith("</svg>")).toBe(true);
  });

  it("exports nested nodes at their world position", () => {
    const svg = exportSvg(doc, ["r"]);
    expect(svg).toContain('transform="matrix(1 0 0 1 100 50) translate(10 10) rotate(45 10 10)"');
  });

  it("draws strokes, lines and paths, and pads bounds by half the stroke", () => {
    expect(exportBounds(doc, ["e"])).toEqual({ x: -2, y: -2, width: 14, height: 24 });
    const svg = exportSvg(doc, ["e", "l", "p", "hidden"]);
    expect(svg).toContain('<ellipse cx="5" cy="10" rx="5" ry="10" fill="none" stroke="#ff0000" stroke-width="4"/>');
    expect(svg).toContain('<line x1="0" y1="0" x2="30" y2="0" fill="none" stroke="#1f1f1f" stroke-width="1"/>');
    expect(svg).toContain('d="M0 0 C5 0 10 10 10 10 L0 0 Z"');
    expect(exportSvg(doc, [])).toBeUndefined();
  });

  it("draws a group as its children only, padded by none of its own stroke", () => {
    const grouped = docWith(
      (d) => add(d, "group", "g", { x: 5, y: 5, width: 20, height: 20 }),
      (d) => add(d, "rect", "a", { parentId: "g", x: 0, y: 0, width: 20, height: 20 }),
    );
    expect(exportBounds(grouped, ["g"])).toEqual({ x: 5, y: 5, width: 20, height: 20 });
    expect(sceneSvg(grouped)).toBe('<g transform="translate(5 5)"><g><rect width="20" height="20" fill="#d4d4d4"/></g></g>');
  });

  it("anchors text by its alignment", () => {
    const texts = docWith(
      (d) => add(d, "text", "left", { width: 60, content: "l" }),
      (d) => add(d, "text", "center", { width: 60, content: "c", align: "center" }),
    );
    expect(exportSvg(texts, ["left"])).toMatch(/text-anchor="start"[^>]*><tspan x="0"/);
    expect(exportSvg(texts, ["center"])).toMatch(/text-anchor="middle"[^>]*><tspan x="30"/);
  });

  it("escapes every attribute, ids included", () => {
    const hostile = docWith((d) => add(d, "frame", 'x"><script>', { width: 10, height: 10 }), (d) => add(d, "rect", "r", { parentId: 'x"><script>' }));
    expect(sceneSvg(hostile)).not.toContain("<script>");
  });

  it("draws the whole scene for the canvas, leaving out excluded nodes", () => {
    const scene = sceneSvg(doc, new Set(["t"]));
    expect(scene.startsWith('<g transform="translate(100 50)">')).toBe(true);
    expect(scene).toContain("<ellipse");
    expect(scene).not.toContain("<text");
    // frame fill, its clip shape and r; the hidden rect is left out
    expect(scene.match(/<rect/g)).toHaveLength(3);
  });
});
