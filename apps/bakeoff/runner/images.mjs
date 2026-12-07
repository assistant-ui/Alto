// A craft run's check pictures, read inside a container of its own (craft.ts runs this as `node`, with no network and
// no token, the run's folder at /work). argv[1] is JSON, { project, paths, max }: the project's folder and the
// pictures' paths in it, as Craft Anything's checks name them (checks/round-1/screenshot-1440.png). Only regular files
// inside the project are read (no link is followed), each up to max bytes. It prints one JSON line, { images }: each
// { path, data } (base64), or { path, skipped } with why it was left out.
import { lstatSync, readFileSync, realpathSync } from "node:fs";
import { resolve, sep } from "node:path";

const { project, paths, max } = JSON.parse(process.argv[1]);
const root = realpathSync(project);
const images = paths.map((path) => {
  const at = resolve(root, path);
  if (!at.startsWith(root + sep)) return { path, skipped: "outside the project" };
  let stat;
  try {
    stat = lstatSync(at);
  } catch {
    return { path, skipped: "missing" };
  }
  if (!stat.isFile() || realpathSync(at) !== at) return { path, skipped: "not a file" };
  if (stat.size > max) return { path, skipped: `${stat.size} bytes, past ${max}` };
  return { path, data: readFileSync(at).toString("base64") };
});
process.stdout.write(`${JSON.stringify({ images })}\n`);
