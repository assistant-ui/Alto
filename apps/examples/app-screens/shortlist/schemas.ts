import { z } from "zod";

export const candidate = z.object({ id: z.string() });
