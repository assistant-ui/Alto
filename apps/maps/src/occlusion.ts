// The ground's ambient occlusion as map tiles at `occlusion://{z}/{x}/{y}`, worked out from elevation in a worker of
// its own (occlusion.worker.ts) the first time a tile is drawn. Nothing is hosted for it.
//
// Logs: each tile's time at debug level, and a tile over its budget as info.
import { addProtocol } from "maplibre-gl";
import type { Answer, Ask } from "./occlusion.worker";

/** A tile should take no longer than this to work out, so the worker keeps up with a pan. */
const BUDGET_MS = 30;

let worker: Worker | undefined;
const waiting = new Map<number, (answer: Answer) => void>();
let asked = 0;

addProtocol("occlusion", async ({ url }) => {
  if (!worker) {
    worker = new Worker(new URL("./occlusion.worker.ts", import.meta.url), { type: "module" });
    worker.onmessage = ({ data }: MessageEvent<Answer>) => {
      waiting.get(data.id)?.(data);
      waiting.delete(data.id);
    };
  }
  const [z, x, y] = url.slice("occlusion://".length).split("/").map(Number) as [number, number, number];
  const id = asked++;
  const answer = await new Promise<Answer>((done) => {
    waiting.set(id, done);
    worker!.postMessage({ id, z, x, y } satisfies Ask);
  });
  if ("problem" in answer) throw new Error(`occlusion ${z}/${x}/${y}: ${answer.problem}`);
  if (answer.ms !== undefined) {
    if (answer.ms > BUDGET_MS) console.info(`[maps] occlusion ${z}/${x}/${y} took ${Math.round(answer.ms)}ms`);
    else console.debug(`[maps] occlusion ${z}/${x}/${y} ${answer.ms.toFixed(1)}ms`);
  }
  return { data: answer.image };
});
