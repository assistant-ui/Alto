// Stands in for @assistant-ui/react's toolkit helpers. Like the real
// humanTool(), it throws when a server module calls it uncompiled.
export const defineToolkit = <T>(tools: T): T => tools;
export function humanTool(): never {
  throw new Error("humanTool() has no runtime implementation");
}
