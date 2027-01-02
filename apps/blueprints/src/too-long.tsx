import { tooLong } from "alto-ui/too-long";
import type { ReactNode } from "react";

/** A field and, only when its words are too many to be saved, a line under it that says so: the field takes them all (alto-ui/too-long). */
export function TooLong({ text, most, to = "save it", children }: { text: string; most: number; to?: string; children: ReactNode }) {
  const said = tooLong(text.trim().length, most, to);
  return (
    <>
      {children}
      {said && <p role="status" className="text-sm text-destructive">{said}</p>}
    </>
  );
}
