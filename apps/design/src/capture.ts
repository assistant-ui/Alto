import { xmlText } from "alto-ui/xml-text";
import { maxScreenshot, picture } from "../shared/model";
import { finishDrawing } from "./drawing";

/** The layer as a PNG in base64, small enough to send to an agent, or for a person's file (`whole`) as large as it is. */
export async function snapshot(element: HTMLElement, fonts: string, whole = false) {
  finishDrawing();
  await document.fonts.ready;
  await Promise.all([...element.querySelectorAll("img")].map((img) => img.decode()));
  const clone = element.cloneNode(true) as HTMLElement;
  const original = [element, ...element.querySelectorAll("*")];
  const nodes = [clone, ...clone.querySelectorAll<HTMLElement>("*")];
  const pictures = new Set<string>();
  for (const [i, node] of nodes.entries()) {
    const style = getComputedStyle(original[i]!);
    node.style.cssText = [...style].filter((k) => !k.startsWith("--")).map((k) => k + ":" + style.getPropertyValue(k)).join(";");
    node.style.animation = "none";
    node.style.transition = "none";
    // Copied as a colour, this one would paint a placeholder like typed text.
    node.style.webkitTextFillColor = "currentcolor";
    // A nested block that is as tall as its content stays so, or its last child's bottom margin would add no space below it. A flex or grid item keeps its pixels, or it would be shrunk or stretched anew.
    const block = original[i]!;
    const last = block.lastElementChild;
    if (i && last && block instanceof HTMLElement && /^(block|list-item)$/.test(style.display) && !/flex|grid|contents/.test(node.parentElement!.style.display) && style.aspectRatio === "auto" && !getComputedStyle(last).display.startsWith("inline")) {
      const height = block.computedStyleMap?.().get("height")?.toString() ?? "";
      if (/^(auto|(fit|min|max)-content)$/.test(height) || (height.includes("%") && /auto|%|-content/.test(node.parentElement!.style.height))) node.style.height = height;
    }
    for (const url of [(node as HTMLImageElement).src, /^url\("(.+)"\)$/.exec(style.backgroundImage)?.[1]]) if (url && picture.safeParse(url).success) pictures.add(url);
  }
  // offsetWidth is rounded, and a line of text as wide as the layer needs all of it. Inline text can have a width it isn't drawn with.
  const inline = clone.style.display === "inline" && !element.clientWidth;
  const size = (whole: number, own: string) => whole && (inline ? whole + 1 : Math.max(whole, Math.round(parseFloat(own) || 0)));
  let width = size(element.offsetWidth ?? element.clientWidth, clone.style.width), height = size(element.offsetHeight ?? element.clientHeight, clone.style.height);
  if (!width || !height) throw new Error("Select a visible layer for the screenshot.");
  // Never inline: in a line of text a small one would sit lower, with its bottom cut off.
  let display = clone.style.display.replace(/^inline-?/, "") || "block";
  // In a row or a grid, or placed freely, a block has its children's margins inside, as an inline-block has.
  const inside = clone.style.display === "inline-block" || /absolute|fixed/.test(clone.style.position) || /flex|grid/.test(getComputedStyle(element.parentElement ?? element).display);
  if (display === "block" && inside) display = "flow-root";
  Object.assign(clone.style, { display, position: "relative", inset: "auto", margin: "0", ...(inline && { width: width + "px", height: height + "px" }), maxWidth: "none", maxHeight: "none" });
  // Any other block lets its first child's top margin out, which would push it down in the picture: it goes back up by as much as in this trial, where a grid keeps the margin inside.
  const trial = document.createElement("div");
  trial.style.cssText = "display:flow-root;position:fixed;visibility:hidden";
  trial.append(clone);
  document.body.append(trial);
  const { top } = clone.getBoundingClientRect();
  trial.style.display = "grid";
  let down = clone.getBoundingClientRect().top - top;
  // A turned layer reaches past its own box, so the picture is as large as what it covers.
  const { rotate } = clone.style;
  if (rotate && rotate !== "none") {
    const covers = clone.getBoundingClientRect();
    clone.style.rotate = "none";
    const own = clone.getBoundingClientRect();
    clone.style.rotate = rotate;
    clone.style.left = own.left - covers.left + "px";
    down += own.top - covers.top;
    [width, height] = [covers.width, covers.height].map((n) => Math.ceil(n - 0.01)) as [number, number];
  }
  clone.style.top = down + "px";
  trial.remove();
  const source = xmlText(new XMLSerializer().serializeToString(clone));
  // WebKit can be done decoding this SVG before a large picture in its HTML is ready to draw. With the same picture in an <image> first, unseen, it is.
  const ready = [...pictures].map((url) => '<image href="' + url + '" width="1" height="1" opacity="0"/>').join("");
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="' + width + '" height="' + height + '"><style>' + fonts + '</style>' + ready + '<foreignObject width="100%" height="100%">' + source + "</foreignObject></svg>";
  const image = new Image();
  image.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);
  await image.decode();
  for (let scale = whole ? 1 : Math.min(1, 1600 / Math.max(width, height)); scale > 0.02; scale *= 0.7) {
    // A new one each time: Chromium draws nothing more on one that was too large for it.
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    const pen = canvas.getContext("2d")!;
    // In WebKit those pictures would have rough edges at the usual quality.
    pen.imageSmoothingQuality = "medium";
    pen.drawImage(image, 0, 0, canvas.width, canvas.height);
    const png = canvas.toDataURL().split(",")[1]!;
    if (png && (whole || png.length <= maxScreenshot)) return png;
  }
  throw new Error("This picture is too large. Select a smaller layer.");
}
