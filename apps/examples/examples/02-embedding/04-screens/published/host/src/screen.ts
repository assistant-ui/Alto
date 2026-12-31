import { unstable_tool as tool, type Services } from "@alto-os/shell";
import * as z from "zod";

export function screen(request: { screen: string; input: unknown }, actions?: Services["unstable_tools"], allow: readonly string[] = []) {
  const outputSchema = z.strictObject({ screen: z.string(), input: z.json() });
  const readScreen = tool({ outputSchema, execute: () => outputSchema.parse(request) });
  const offered = Object.entries(actions ?? {}).filter(([name]) => allow.includes(name));
  return { services: { unstable_tools: { ...Object.fromEntries(offered), readScreen } } };
}
