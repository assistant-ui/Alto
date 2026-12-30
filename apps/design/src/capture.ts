import { xmlText } from "alto-ui/xml-text";
import { maxScreenshot } from "../shared/model";
import { finishDrawing } from "./drawing";

export async function snapshot(element: HTMLElement, fonts: string) {
  finishDrawing();
  await document.fonts.ready;
  await Promise.all([...element.querySelectorAll("img")].map((img) => img.decode()));
  const clone = element.cloneNode(true) as HTMLElement;
  const original = [element, ...element.querySelectorAll("*")];
  const nodes = [clone, ...clone.querySelectorAll<HTMLElement>("*")];
  for (const [i, node] of nodes.entries()) {
    const style = getComputedStyle(original[i]!);
    node.style.cssText = [...style].filter((k) => !k.startsWith("--")).map((k) => k + ":" + style.getPropertyValue(k)).join(";");
    node.style.animation = "none";
    node.style.transition = "none";
    // Copied as a colour, this one would paint a placeholder like typed text.
    node.style.webkitTextFillColor = "currentcolor";
  }
  const width = element.offsetWidth ?? element.clientWidth, height = element.offsetHeight ?? element.clientHeight;
  if (!width || !height) throw new Error("Select a visible layer for the screenshot.");
  Object.assign(clone.style, { position: "relative", inset: "auto", margin: "0", width: width + "px", height: height + "px", maxWidth: "none", maxHeight: "none" });
  const source = xmlText(new XMLSerializer().serializeToString(clone));
  const svg = element instanceof SVGSVGElement ? source : '<svg xmlns="http://www.w3.org/2000/svg" width="' + width + '" height="' + height + '"><style>' + fonts + '</style><foreignObject width="100%" height="100%">' + source + "</foreignObject></svg>";
  const image = new Image();
  image.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);
  await image.decode();
  const canvas = document.createElement("canvas");
  for (let scale = Math.min(1, 1600 / Math.max(width, height)); scale > 0.02; scale *= 0.7) {
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    canvas.getContext("2d")!.drawImage(image, 0, 0, canvas.width, canvas.height);
    const png = canvas.toDataURL().split(",")[1]!;
    if (png && png.length <= maxScreenshot) return png;
  }
  throw new Error("This picture is too large. Select a smaller layer.");
}
