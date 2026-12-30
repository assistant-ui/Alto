import { alto } from "@alto-os/sdk";

/**
 * The name a person gave the file, by its LiveWorker's `id`: in New, or since. Undefined where nobody typed one (its app's or
 * Alto's stands there), and for somebody else's file. What a new file's own title starts as.
 */
export async function typedName(id: string): Promise<string | undefined> {
  const file = (await alto.files.list()).find((f) => f.actor === id);
  return (file as { named?: true } | undefined)?.named ? file!.name : undefined;
}
