import * as z from "zod";

const subject = z.string().min(1).max(160);
const message = z.strictObject({ to: z.string().min(1).max(160), subject, body: z.string().max(2000) });
const summary = z.strictObject({ id: z.string().min(1).max(64), subject, preview: z.string().max(120) });
export type Message = z.infer<typeof message>;
export type Summary = z.infer<typeof summary>;

function screen<const Name extends string, Input extends z.ZodType>(name: Name, description: string, input: Input) {
  return z.strictObject({ screen: z.literal(name), input }).describe(description);
}

// One schema for discovery (npm run screens) and for checking the request inside the app.
export const screens = z.discriminatedUnion("screen", [
  screen("EmailList", "Show saved draft previews in order.", z.array(summary)),
  screen("Compose", "Let someone edit one draft and save its text. Never sends email.", message),
]);
