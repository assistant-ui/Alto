import { StatewireReject } from "statewire/host";
import { ID, LIMITS } from "../../shared/community";

export const reject = (message: string, code: string): never => {
  throw new StatewireReject(message, { code });
};

/** Seconds, as a person reads them: "12 s", "2 min". */
export const wait = (s: number) => (s < 60 ? `${s} s` : `${Math.ceil(s / 60)} min`);

export const checkId = (id: unknown, what: string): string => {
  if (typeof id !== "string" || !ID.test(id)) reject(`A ${what}'s id is 1 to 40 letters, digits, dashes or underscores.`, "bad-id");
  return id as string;
};

/** Tags as they are kept: trimmed, each once. `from`: the ones a post may have. */
export const tagsOf = (raw: unknown, from?: string[]): string[] => {
  if (!Array.isArray(raw) || raw.some((t) => typeof t !== "string")) reject("Tags are a list of words.", "bad-tags");
  const tags = [...new Set((raw as string[]).map((t) => t.trim()).filter(Boolean))];
  if (tags.length > LIMITS.tags) reject(`A forum has at most ${LIMITS.tags} tags.`, "full");
  if (tags.some((t) => [...t].length > LIMITS.tag)) reject(`A tag is at most ${LIMITS.tag} characters.`, "too-long");
  const no = from && tags.find((t) => !from.includes(t));
  if (no) reject(`This forum has no tag "${no}".`, "bad-tags");
  return tags;
};

export const text = (raw: unknown, max: number, what: string, required = false): string => {
  if (typeof raw !== "string" || (required && !raw.trim())) reject(`${what} needs some words.`, "empty");
  const t = (raw as string).trim();
  if ([...t].length > max) reject(`${what} is at most ${max} characters.`, "too-long");
  return t;
};
