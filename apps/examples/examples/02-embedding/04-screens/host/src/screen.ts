import type { EmbedOptions, Services } from "@alto-os/shell";

export function screen(request: { screen: string; input: unknown }, actions?: Services["unstable_tools"], allow: readonly string[] = []) {
  return {
    unstable_screen: { request, allow },
    services: { unstable_tools: actions },
  } satisfies Partial<EmbedOptions>;
}
