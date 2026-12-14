// The examples on disk, for the scripts and the dev server; the page reads them through import.meta.glob instead
// (gallery/examples.ts), since it can't use Node's fs.
import { readdirSync } from "node:fs";
import { NUMBERED, exampleFolders, type ExampleFolder } from "./examples.ts";

/** Every example under `dir` (examples/), in order. */
export function listExamples(dir: string): ExampleFolder[] {
  const areas = readdirSync(dir).filter((a) => NUMBERED.test(a));
  return exampleFolders(areas.flatMap((a) => readdirSync(`${dir}/${a}`).map((e) => `${a}/${e}`)));
}
