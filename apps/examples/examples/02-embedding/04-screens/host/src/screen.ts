import type { EmbedOptions, Services } from "@alto-os/shell";

export function screen(path: string, data: unknown, tools?: Services["unstable_tools"]) {
  return {
    path,
    data,
    unstable_actions: { "/reply.html": ["saveDraft"] },
    services: { unstable_tools: tools },
  } satisfies Partial<EmbedOptions>;
}
