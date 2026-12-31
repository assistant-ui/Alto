// A picture made from a person's words, new or out of the one that is here: one call of a model (@alto-os/sdk aiCall),
// whose answer the page takes in as a file like any other. Google's and OpenAI's models are the AI Gateway app's to call,
// with the person's own key. Claude makes no pixels: it draws an SVG, also when Alto has it answer for one of the others.
import { aiCall, CloudError, type StreamPart } from "@alto-os/sdk";
import { ClaudeIconLogo, GeminiLogo, OpenaiLogo } from "alto-ui/kit/logos";
import { wholeLetters } from "alto-ui/save-name";
import type { Size } from "../shared/picture";

export const CLAUDE = "claude-opus-5-6";
/** `by`: the key it takes. `for`: what it is good at. */
export const MODELS = [
  { id: "google/gemini-nano-banana-3", name: "Nano Banana", by: "a Google key", for: "Photos and art", icon: GeminiLogo },
  { id: "openai/gpt-image-2.6-sunburst", name: "GPT Image", by: "an OpenAI key", for: "Photos and art", icon: OpenaiLogo },
  { id: CLAUDE, name: "Claude", by: undefined, for: "Flat drawings", icon: ClaudeIconLogo },
] as const;
export const SHAPES = [
  { name: "Square", ratio: "1:1", w: 1024, h: 1024 },
  { name: "Landscape", ratio: "3:2", w: 1536, h: 1024 },
  { name: "Portrait", ratio: "2:3", w: 1024, h: 1536 },
  { name: "Wide", ratio: "16:9", w: 1536, h: 864 },
  { name: "Tall", ratio: "9:16", w: 864, h: 1536 },
] as const;
export type Shape = (typeof SHAPES)[number];

export const modelOf = (id?: string) => MODELS.find((one) => one.id === id) ?? MODELS[0];
export const shapeOf = (name?: string): Shape => SHAPES.find((one) => one.name.toLowerCase() === name?.toLowerCase()) ?? SHAPES[0];

/** What is asked for. `of`: the picture it is made out of, as it shows, instead of a new one in a `shape`. */
export type Ask = { words: string; model: string; shape: Shape; of?: { picture: Blob; size: Size } };

/** `drawn`: Claude drew it, whichever model was asked. */
export async function make({ words, model, shape, of }: Ask, signal: AbortSignal): Promise<{ file: File; drawn: boolean }> {
  const { w, h } = of ? near(of.size) : shape;
  const picture = of && { type: "file", mediaType: of.picture.type, data: { type: "data", data: await base64(of.picture) } };
  const answer = aiCall(
    {
      prompt: [
        { role: "system", content: of ? CHANGE : NEW.replace("SIZE", `0 0 ${w} ${h}`) },
        { role: "user", content: [...(picture ? [picture] : []), { type: "text", text: of ? words : `${words}\n\nThe picture's aspect ratio is ${shape.ratio}.` }] },
      ],
      maxOutputTokens: 24_000,
      providerOptions: { ...(!of && { google: { imageConfig: { aspectRatio: shape.ratio } } }), openai: { size: `${w}x${h}` } },
    },
    model,
    signal,
  );
  let made: { mediaType: string; data: string } | undefined;
  let text = "";
  let why = "";
  const reader = answer.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    const part = value as StreamPart & { mediaType?: string; data?: { type?: string; data?: unknown }; delta?: string; finishReason?: { unified?: string }; error?: unknown };
    if (part.type === "error") throw part.error;
    // The last one: a model may answer with a try before it.
    if (part.type === "file" && part.mediaType?.startsWith("image/") && typeof part.data?.data === "string") made = { mediaType: part.mediaType, data: part.data.data };
    if (part.type === "text-delta") text += part.delta ?? "";
    if (part.type === "finish") why = part.finishReason?.unified ?? "";
  }
  if (made) return { file: new File([Uint8Array.from(atob(made.data), (c) => c.charCodeAt(0))], nameFor(words, made.mediaType.split("/")[1]!), { type: made.mediaType }), drawn: false };
  const drawing = /<svg[\s\S]*<\/svg>/i.exec(text)?.[0];
  if (drawing && !of) return { file: new File([sized(drawing, shape)], nameFor(words, "svg"), { type: "image/svg+xml" }), drawn: true };
  if (why === "content-filter") throw new CloudError("refused", "The model won't make this picture. Try other words.");
  if (why === "length") throw new CloudError("too-long", "The drawing got too long to finish. Ask for something simpler.");
  throw new CloudError("no-picture", text.trim() ? `No picture came back. It said: ${text.trim().slice(0, 240)}` : "No picture came back. Try again, or try other words.");
}

const NEW = `Make the one picture the person asks for. Answer with the picture and nothing else.
If you can't output images, draw it as one SVG document and answer with that alone, from <svg to </svg>: viewBox "SIZE", all of it filled, with plain shapes, gradients and paths. Plan the composition first, then build it from back to front with care for light, depth and proportion, in a few colors that go together. No script, no animation, no links to other files, and words only where the person asks for them.`;
const CHANGE = `Change the picture as the person says. Answer with the whole changed picture and nothing else: the same framing and size, and all they don't speak of as it is.
If you can't output images, say so in one short sentence.`;

/** What the person will know it by: the start of their words, as a file's name. */
const nameFor = (words: string, kind: string) => {
  const plain = words.replace(/[/\\\p{Cc}.]+/gu, " ").replace(/\s+/g, " ").trim();
  const begin = wholeLetters(plain, 48);
  const short = begin === plain ? plain : begin.replace(/\s+\S*$/, "");
  return `${short ? short[0]!.toUpperCase() + short.slice(1) : "Picture"}.${kind === "jpeg" ? "jpg" : kind}`;
};
/** The drawing as every browser reads it, at a size of its own. */
function sized(drawing: string, { w, h }: Size): string {
  const doc = new DOMParser().parseFromString(/<svg[^>]*\sxmlns=/i.test(drawing) ? drawing : drawing.replace(/<svg/i, '<svg xmlns="http://www.w3.org/2000/svg"'), "image/svg+xml");
  if (doc.querySelector("parsererror")) throw new CloudError("no-picture", "The drawing came back broken. Try again.");
  const root = doc.documentElement;
  if (!root.hasAttribute("viewBox")) root.setAttribute("viewBox", `0 0 ${w} ${h}`);
  const [, , wide, high] = root.getAttribute("viewBox")!.split(/[\s,]+/).map(Number);
  root.setAttribute("width", String(wide || w));
  root.setAttribute("height", String(high || h));
  return new XMLSerializer().serializeToString(doc);
}
/** A size OpenAI makes pictures in, shaped as this one: sides of 16 pixels each, about 1.5 million in all, at most three times as long as wide. */
function near({ w, h }: Size): Size {
  const long = Math.min(3, Math.max(1 / 3, w / h));
  const side = (n: number) => Math.round(n / 16) * 16;
  return { w: side(Math.sqrt(1_500_000 * long)), h: side(Math.sqrt(1_500_000 / long)) };
}
const base64 = (blob: Blob) =>
  new Promise<string>((done, fail) => {
    const reader = new FileReader();
    reader.onload = () => done((reader.result as string).split(",")[1]!);
    reader.onerror = () => fail(reader.error);
    reader.readAsDataURL(blob);
  });
