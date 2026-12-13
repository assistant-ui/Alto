// A copy of assistant-ui/tracehub src/protocol/trailers.ts at e5ddbad8f94445b78a6d579c72264dc815c64c68: change it there, then pnpm tracehub:sync.
export const WEB_URL = "https://tracehub.aui.dev";
const ID = /^[0-9a-f]{16}$/;
const LINE = /^[ \t]*Assisted-by:[ \t]*(?:\S*\/)?([0-9a-f]{16})[ \t]*$/gm;
const PULL =
  /^[ \t]*Assisted-by:[ \t]*\S*\/pr\/([\w.-]+)\/([\w.-]+)\/([1-9]\d{0,9})[ \t]*$/gm;

export function isTraceId(s: string): boolean {
  return ID.test(s);
}

export function traceUrl(
  target: { owner: string; repo: string },
  id: string,
  base = WEB_URL,
): string {
  return `${base}/t/${target.owner.toLowerCase()}/${target.repo.toLowerCase()}/${id}`;
}

// Squashed commits put trailers in the body, where git's trailer parser no longer sees them.
export function traceIds(message: string): string[] {
  return [...new Set([...message.matchAll(LINE)].map((m) => m[1]!))];
}

export function pullUrl(
  target: { owner: string; repo: string },
  number: number,
  base = WEB_URL,
): string {
  return `${base}/pr/${target.owner.toLowerCase()}/${target.repo.toLowerCase()}/${number}`;
}

// The pull requests of the repository a message links to: a squash merge
// names its pull request once instead of each squashed commit's trace.
export function pullNumbers(
  message: string,
  target: { owner: string; repo: string },
): number[] {
  const numbers = [...message.matchAll(PULL)]
    .filter(
      (m) =>
        m[1]!.toLowerCase() === target.owner.toLowerCase() &&
        m[2]!.toLowerCase() === target.repo.toLowerCase(),
    )
    .map((m) => Number(m[3]));
  return [...new Set(numbers)];
}
