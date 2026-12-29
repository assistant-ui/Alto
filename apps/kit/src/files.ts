// The person's files of this app: one for each piece they opened.
import { alto, CloudError } from "@alto-os/sdk";
import { PIECES } from "../shared/pieces";

export const nameOf = (piece: string) => PIECES.find(([file]) => file === piece)?.[1];

/** What to say when Alto refused: its own words, or that this page isn't in Alto. */
export const refused = (e: unknown) => (e instanceof CloudError && e.code === "no-shell" ? "Open Kit in Alto to open a piece as a file." : e instanceof Error ? e.message : String(e));

/**
 * Opens the person's file of a piece in its own tab, made the first time. It is found by its name, then asked what it is:
 * Panels starts as Panel does. One they gave another name is theirs, and the piece gets a new file.
 */
export async function openPiece(piece: string): Promise<void> {
  const name = nameOf(piece)!;
  for (const f of await alto.files.list()) {
    if (!f.actor || !f.name.startsWith(name)) continue;
    // Someone else's, shared with them, isn't theirs.
    const worker = await alto.liveWorkers.open(f.actor);
    if (worker.roles.includes("owner") && (await worker.call("piece")) === piece) return alto.files.open(f.address);
  }
  const { id } = await alto.liveWorkers.create("Kit");
  await (await alto.liveWorkers.open(id)).call("show", piece);
  const made = (await alto.files.list()).find((f) => f.actor === id);
  if (!made) throw new Error(`${name} was made, but didn't open. Find it in your files.`);
  // Its page gives it its name (main.tsx).
  await alto.files.open(made.address);
}
