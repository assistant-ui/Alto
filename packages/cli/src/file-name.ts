/** The name a downloaded file gets here when its caller gave none: what an app says of it, never as a path. */
import { basename } from "node:path";

/** The endings no program loads by a file's name: pictures, sound, film, PDF, tables and archives. */
const OWN = "png|jpe?g|gif|webp|heic|mp3|m4a|wav|ogg|mp4|mov|pdf|csv|zip";
/** A whole name to keep: one of those endings, and no colon (Windows writes to the file named before it). */
const KEPT = new RegExp(String.raw`^[^:\p{Cc}]+\.(${OWN})$`, "iu");
const KNOWN_ENDING = new RegExp(String.raw`\.(${OWN}|txt|md|json|log)$`, "i");

/** `file`, with the ending of `name` when it is a known one: for a file nobody looked at yet (`attachment get --temp`). */
export const plainName = (name: string): string => `file${KNOWN_ENDING.exec(name)?.[0].toLowerCase() ?? ""}`;

/**
 * The name to save a file under: its own without its folders where no program loads one like it by its name, else
 * `file` with its ending (AGENTS.md, .env, package.json: whoever sent it chose what the next program here reads).
 */
export function savedName(sent: string): string {
  const name = basename(sent.replace(/\\/g, "/"));
  return KEPT.test(name) ? name : `file${/(?<=.)\.[a-z0-9]{1,10}$/i.exec(name)?.[0].toLowerCase() ?? ""}`;
}

/** What the line about a saved file adds when it isn't under the name it was sent with. */
export const sentAs = (sent: string, saved: string): string => (sent === saved ? "" : `, sent as ${JSON.stringify(sent.slice(0, 200))}`);
