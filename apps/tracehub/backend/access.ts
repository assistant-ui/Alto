// Who may read and upload a repository's traces on this host: the hosted TraceHub's rule (PRIVACY.md, "Who sees a
// trace"), current GitHub write, maintain or admin access to the exact repository. appOS asks GitHub as the person
// calling (env.appos.github, appos-examples/gallery/docs/01-spec/09-github.md); the app never sees their token. Every route asks here, per
// repository, before it reads or stores anything, and an answer GitHub can't give is a no.
import type { RepoScope } from "../upstream/tracehub/src/storage/keys";

export interface Github {
  permission(owner: string, repo: string): Promise<string | null>;
}

const MAINTAINERS = ["write", "maintain", "admin"];

/** GitHub can't be asked as this person: why, in words the CLI and the page print. */
export class NoGithub extends Error {}

const WHY = "TraceHub shows a repository's traces to people with write access to it on GitHub.";
const REASONS: Record<string, string> = {
  "not-connected": `Connect GitHub in appOS Settings. ${WHY}`,
  ask: `Open TraceHub in appOS and allow it to use your GitHub. ${WHY}`,
  denied: `GitHub is turned off for TraceHub: reset it for TraceHub in appOS Settings, then open TraceHub and allow it. ${WHY}`,
  reconnect: `GitHub no longer accepts appOS's sign-in: connect GitHub again in appOS Settings. ${WHY}`,
};

/** Whether the caller has write access to the repository on GitHub. Throws NoGithub when GitHub can't be asked. */
export async function mayAccess(github: Github | undefined, scope: RepoScope): Promise<boolean> {
  if (!github) throw new NoGithub(`This appOS offers no GitHub. ${WHY}`);
  try {
    return MAINTAINERS.includes((await github.permission(scope.owner, scope.repo)) ?? "");
  } catch (e) {
    const code = (e as { code?: unknown }).code;
    const message = e instanceof Error ? e.message : String(e);
    throw new NoGithub((typeof code === "string" && REASONS[code]) || `${message} ${WHY}`);
  }
}

export const refusal = (scope: RepoScope) => `Only people with write access to ${scope.owner}/${scope.repo} on GitHub read and upload its traces.`;
