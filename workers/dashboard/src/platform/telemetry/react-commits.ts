/**
 * The React work in the shell's slow spots (sandbox/src/slow-spots.ts): which updates React committed in a frame, so a
 * long frame's or an INP's report names the component an update started at, not only React's scheduler (long animation
 * frames name MessagePort.onmessage) or nothing (a render cut into slices under 5 ms names no script). As the Board
 * page's (board-ui react-commits.ts), in the same shape: nomOS keeps it as a perf group's `react` and `nomos perf show`
 * prints it.
 *
 * React calls a DevTools hook on every commit, production builds too (`__REACT_DEVTOOLS_GLOBAL_HOOK__`, read once as
 * react-dom loads: the shell's startup script, startup.ts, puts a stand-in there first where React DevTools hasn't).
 * React reads the hook's onCommitFiberRoot at each commit, so `watchCommits` wraps it any time after; the one it wraps
 * (React DevTools', the dev server's refresh runtime) still runs after ours. Each commit we walk only what React visited
 * (a subtree it bailed out of keeps its old child, which we skip, as DevTools does), so a commit costs about what it
 * rendered, and keep for a few seconds: when, how many components rendered, and its updates' starts.
 *
 * An update's start is a component that rendered while its nearest component above didn't: its own state or store, a
 * context it reads, new props from a non-component parent, or a mount. It is named by the component's name (the build
 * keeps the shell's components' names: vite.config.ts keepComponentNames) and why, never a value: "props", "state 2,5"
 * (which hooks changed), "state" (a class's), "context", "mount". Production React keeps no render times; the frame's
 * own time is the update's cost.
 */

/** What React did in a frame: how many commits, how many components rendered, where the biggest updates started, and the components it rendered most. */
export type FrameWork = { commits: number; rendered: number; updates?: FrameUpdate[]; drawn?: FrameDrawn[] };
export type FrameDrawn = { name: string; rendered: number };
export type FrameUpdate = { name: string; why: string; rendered: number };

type Fiber = {
  tag: number;
  type?: unknown;
  flags: number;
  child: Fiber | null;
  sibling: Fiber | null;
  alternate: Fiber | null;
  memoizedProps?: unknown;
  memoizedState?: unknown;
};
type Commit = { at: number; rendered: number; updates: FrameUpdate[]; drawn: Map<string, number> };
type Hook = { supportsFiber?: boolean; onCommitFiberRoot?: (id: number, root: { current: Fiber }, ...rest: unknown[]) => void };

/** Function, class, forwardRef and simple memo components: what renders. */
const COMPONENT = new Set([0, 1, 11, 15]);
/** React's PerformedWork flag: the component rendered this commit. */
const PERFORMED_WORK = 1;
/** Commits are kept this long (a long animation frame's entry comes after its frame) and at most this many. */
const KEEP_MS = 5000;
const KEEP_COMMITS = 300;
/** A frame's report names at most this many updates, the biggest first, and this many of the components it drew most. */
const MAX_UPDATES = 3;
const MAX_DRAWN = 5;

const nameOf = (f: Fiber) => {
  const t = f.type as { displayName?: unknown; name?: unknown; render?: { displayName?: unknown; name?: unknown } } | null | undefined;
  const name = t?.displayName || t?.name || t?.render?.displayName || t?.render?.name;
  return typeof name === "string" && /^[\w$.]{1,60}$/.test(name) ? name : "?";
};

type HookState = { memoizedState: unknown; queue: unknown; next: HookState | null } | null;

/** Why an update's start rendered, in the code's words only. */
function whyOf(f: Fiber): string {
  const prev = f.alternate;
  if (!prev) return "mount";
  if (prev.memoizedProps !== f.memoizedProps) return "props";
  if (f.tag === 1) return prev.memoizedState !== f.memoizedState ? "state" : "context";
  const hooks: number[] = [];
  let a = prev.memoizedState as HookState;
  let b = f.memoizedState as HookState;
  for (let i = 0; a && b && hooks.length < 4; a = a.next, b = b.next, i++) if (b.queue && a.memoizedState !== b.memoizedState) hooks.push(i);
  return hooks.length ? `state ${hooks.join(",")}` : "context";
}

/** The components a commit rendered under `fiber` and its siblings, adding each update's start to `updates`. `parentDid`: the nearest component above rendered. */
function walk(fiber: Fiber | null, parentDid: boolean, updates: FrameUpdate[], drawn: Map<string, number>): number {
  let n = 0;
  for (let f = fiber; f; f = f.sibling) {
    const prev = f.alternate;
    const component = COMPONENT.has(f.tag);
    const did = component && (!prev || (f.flags & PERFORMED_WORK) !== 0);
    const below = f.child && (!prev || f.child !== prev.child) ? walk(f.child, component ? did : parentDid, updates, drawn) : 0;
    if (did) {
      const name = nameOf(f);
      drawn.set(name, (drawn.get(name) ?? 0) + 1);
      if (!parentDid) updates.push({ name, why: whyOf(f), rendered: below + 1 });
    }
    n += below + (did ? 1 : 0);
  }
  return n;
}

/** What `commits` did from `start` to `end` (the page's clock): updates by name and why, the biggest first. */
function workIn(commits: readonly Commit[], start: number, end: number): FrameWork {
  const merged = new Map<string, FrameUpdate>();
  const drew = new Map<string, number>();
  let count = 0;
  let rendered = 0;
  for (const c of commits) {
    if (c.at < start || c.at > end) continue;
    count++;
    rendered += c.rendered;
    for (const [name, n] of c.drawn) drew.set(name, (drew.get(name) ?? 0) + n);
    for (const u of c.updates) {
      const key = `${u.name} ${u.why}`;
      const same = merged.get(key);
      if (same) same.rendered += u.rendered;
      else merged.set(key, { ...u });
    }
  }
  const updates = [...merged.values()].sort((a, b) => b.rendered - a.rendered).slice(0, MAX_UPDATES);
  const drawn = [...drew].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).slice(0, MAX_DRAWN).map(([name, n]) => ({ name, rendered: n }));
  return { commits: count, rendered, ...(updates.length && { updates }), ...(drawn.length && { drawn }) };
}

/** Wraps this window's React commits and returns what they did in a time span; undefined where React has no hook that takes a fiber renderer. */
export function watchCommits(): ((start: number, end: number) => FrameWork) | undefined {
  const hook = (window as { __REACT_DEVTOOLS_GLOBAL_HOOK__?: Hook }).__REACT_DEVTOOLS_GLOBAL_HOOK__;
  if (!hook?.supportsFiber || typeof hook.onCommitFiberRoot !== "function") return undefined;
  const commits: Commit[] = [];
  const theirs = hook.onCommitFiberRoot;
  hook.onCommitFiberRoot = function (id, root, ...rest) {
    try {
      const at = performance.now();
      const updates: FrameUpdate[] = [];
      const drawn = new Map<string, number>();
      commits.push({ at, rendered: walk(root.current.child, false, updates, drawn), updates, drawn });
      while (commits.length > KEEP_COMMITS || (commits.length && commits[0]!.at < at - KEEP_MS)) commits.shift();
    } catch {
      // A tree we can't read never stops React's commit.
    }
    return theirs.call(this, id, root, ...rest);
  };
  return (start, end) => workIn(commits, start, end);
}
