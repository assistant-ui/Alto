import { utcDay } from "../../../../packages/ai/src/limits";
import { META, done, req, transaction } from "./db";

/** Whether this is the first time today (UTC) in this browser, in any of its windows, for what is kept under `key`. */
export async function firstToday(key: string): Promise<boolean> {
  const tx = await transaction(META, "readwrite");
  const meta = tx.objectStore(META);
  const last = await req(meta.get(key));
  if (last !== utcDay()) meta.put(utcDay(), key);
  await done(tx);
  return last !== utcDay();
}
