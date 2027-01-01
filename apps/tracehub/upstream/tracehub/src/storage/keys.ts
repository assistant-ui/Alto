// A copy of assistant-ui/tracehub tracehub/src/storage/keys.ts at c03cbf7318ce9a5c0817aaa8ff2ef10cb4f3df5c: change it there, then pnpm tracehub:sync.
// Where things are in the bucket.
//
//   <owner>/<repo>/traces/<trace id>/<name>          a session's trace at a
//                                                    commit (JSON)
//   <owner>/<repo>/context/<number>/<user id>        the context a user
//                                                    attached to a PR (JSON)
//   _sessions/<user id>/<sign-in>                    a browser's sign-in, while
//                                                    it lasts (empty)
//   _github/<owner>/<repo>/...                       the pull request index
//                                                    (pull-index.ts)

export interface RepoScope {
  owner: string;
  repo: string;
}

function repoPrefix(scope: RepoScope): string {
  return `${scope.owner}/${scope.repo}/`;
}

export function tracePrefix(scope: RepoScope, traceId: string): string {
  return `${repoPrefix(scope)}traces/${traceId}/`;
}

export function traceKey(
  scope: RepoScope,
  traceId: string,
  name: string,
): string {
  return `${tracePrefix(scope, traceId)}${name}`;
}

export function contextPrefix(scope: RepoScope, number: number): string {
  return `${repoPrefix(scope)}context/${number}/`;
}

const SEGMENT = /^[A-Za-z0-9._-]{1,100}$/;

function validRepoSegment(segment: string | undefined): segment is string {
  return (
    !!segment && SEGMENT.test(segment) && segment !== "." && segment !== ".."
  );
}

// The repository a route names. GitHub tells no upper case from lower case
// in a name; the bucket does, so it has the names in lower case.
export function repoScope(
  params: Record<string, string>,
): RepoScope | undefined {
  const { owner, repo } = params;
  if (!validRepoSegment(owner) || !validRepoSegment(repo)) return undefined;
  return { owner: owner.toLowerCase(), repo: repo.toLowerCase() };
}
