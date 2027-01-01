import type { EmbedOptions, Services } from "@alto-os/shell";

export function screen(path: string, data: unknown, tools?: Services["unstable_tools"]) {
  return { path, data, services: { unstable_tools: tools } } satisfies Partial<EmbedOptions>;
}

export function replyPages(path: string, data: object, tools: NonNullable<Services["unstable_tools"]>) {
  return {
    page: screen(path, { ...data, canSave: true }, tools),
    readOnly: screen(path, { ...data, canSave: false }, { finishReply: tools.finishReply }),
  };
}
