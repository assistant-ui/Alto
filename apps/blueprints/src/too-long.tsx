import { tooLong } from "alto-ui/too-long";

/** The line under a field whose words are too many to be saved, only then: the field takes them all (alto-ui/too-long). */
export function TooLong({ text, most, to = "save it" }: { text: string; most: number; to?: string }) {
  const said = tooLong(text.trim().length, most, to);
  return said ? <p role="status" className="text-sm text-destructive">{said}</p> : null;
}
