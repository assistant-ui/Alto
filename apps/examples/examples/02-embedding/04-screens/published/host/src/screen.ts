import { unstable_tool as tool, type Services } from "@alto-os/shell";
import * as z from "zod";

// The published shell opens index.html. Give that page its input over the site bridge.
export function screen(path: string, data: unknown, tools?: Services["unstable_tools"]) {
  const outputSchema = z.strictObject({ path: z.string(), data: z.json() });
  const readView = tool({ outputSchema, execute: () => outputSchema.parse({ path, data }) });
  return { services: { unstable_tools: { ...tools, readView } } };
}

// This version reads its request only at startup.
export function replyPages(path: string, data: unknown, tools: NonNullable<Services["unstable_tools"]>) {
  return { page: screen(path, data, tools), readOnly: undefined };
}
