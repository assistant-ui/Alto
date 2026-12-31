import { z } from "zod";

export const candidate = z.object({ id: z.string() });
export const role = z.object({ id: z.string() });
const says = z.string().min(1).max(120).optional();
export const step = candidate.extend({ step: z.literal("interview"), says });
export const state = role.extend({ state: z.literal("paused"), says });
