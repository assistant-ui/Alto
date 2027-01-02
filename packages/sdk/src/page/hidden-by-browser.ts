/**
 * Whether the browser itself has the page out of sight. In Alto `document.visibilityState` is "hidden" behind another of Alto's tabs
 * too (workers/sandbox/src/behind.ts): nothing is slowed down or ended there, so what goes by that asks here. No export of the package.
 */
export function hiddenByBrowser(): boolean {
  if (typeof document === "undefined") return false;
  const own = typeof Document === "undefined" ? undefined : Object.getOwnPropertyDescriptor(Document.prototype, "visibilityState")?.get;
  return (own ? own.call(document) : document.visibilityState) === "hidden";
}
