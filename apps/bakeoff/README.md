# Bakeoff

`apps/bakeoff` (did:web:alto-os.com:apps:bakeoff) runs a coding agent on a prompt and shows what it
built, for reading where our docs and APIs trip agents up. You write a prompt and pick an agent (Claude Code, or
Antigravity where a runner has agy signed in), its model and effort; a runner takes the run, and the agent starts in a
fresh empty repository with one empty commit and runs on exactly that prompt to its end. A run can start from a base
instead (Start from, or `start`'s `base`): a public git repository's https address, with a branch, tag or commit and a
folder in it (`{ url, ref?, path? }`; the box takes a GitHub folder's link), or an ended run's files (`{ run }`). The
repository's first commit then holds the base's files, the agent gets the prompt on top of them, and the run keeps
the commit it fetched. Whatever it left uncommitted
is then committed, and the run's page shows its files as a tree beside each file's change, in color (from an empty
start, that is the whole diff; lockfiles, generated files and long files start collapsed), compared with the empty
repository or another run, its commits, and its output, drawn with `@assistant-ui/trajectory`'s transcript: the agent's
own trace read as a trajectory, or for a run without one, its log made into one.

- **The file** (`backend/`): the runs live in its SQLite; the page's state holds each run's row with the first 300
  characters of its prompt. `open` follows a keyed Statewire document with the full prompt, commits, craft progress,
  file metadata, trace paths and lengths, and log count. The page asks for file texts, trace text and log entries
  over the socket with `read(id, part, from)`, one piece at a time. It resumes from what it has after reconnecting. Runners
  and agents use its MCP tools (`bakeoffMcpTools` lists them): `list`, `get`, `start`, `craft`, `play`, `answer`,
  `cancel` and `remove`, and a runner's `claim`, `log`, `add_files`, `add_trace`, `add_app`, `progress`, `add_image` and `finish`,
  and the owner's `copy`. Only the person whose claim took a run reports on it. Each person has at most 10 runs queued
  at once, and a file 100 queued or running. A runner wakes on `queued` over the file's event stream (statewire's events/stream).
- **The runner** (`runner/runner.ts`, its command line `runner/bin.ts`;
  `pnpm exec vite build -c apps/bakeoff/runner/vite.config.ts` builds it into one file): an agent on the file signed in as the Alto CLI is, which runs each run in a Docker container that sees only
  the run's folder and the internet. Claude Code keeps its thinking's summaries there (`--thinking-display summarized`),
  and each of its Bash calls' commands is recorded as it runs (`runner/commands.bash`, its BASH_ENV): each simple
  command's text, exit status and own output, which `@assistant-ui/trajectory`'s converter puts on the call (its `addBakeoffCommands`). A firewall set before the agent starts (`runner/firewall.sh`) refuses this
  machine, its LAN, its tailnet and host.docker.internal, and the agent runs as an unprivileged user with every
  capability dropped, so it can't undo it. Its only credential is the agent's own. What it built, and its trace, are
  read in a second container with no network (`runner/collect.mjs`); nothing of a run's is read on the machine itself.
  It claims no run while less than `BAKEOFF_MIN_FREE_MB` (2,048), or a twentieth of the inodes, is free where its runs'
  folders are, and stops the run with the largest folder if either drops under that. That container and the runner's
  others (a convert run's seed and signing, a craft run's) have the sandbox's memory, CPU and process limits, and are
  killed after 5 minutes by a timer the run can't reach, since a run's files can make one wait for good (a git filter's
  command on `git add`). A run someone stopped (`cancel`) is stopped at its next `log` or `progress` call, which answers
  `stop`. `bakeoff-runner copy <from> <to>` copies one file's ended runs into another.
- **Tests** (`shared/runs.ts`, TESTS): a build run can be labeled a test, and its page and row say which.
  Install path: does an agent set the product up the way our docs say when the prompt names that path? Its
  assistant-ui chat starts from Run 68 (create-next-app's app, dependencies installed) with a prompt naming
  `npx assistant-ui@latest setup --unattended` and OpenAI. Discoverability: the bare prompt ("build me a small chat
  with assistant-ui") in an empty repository: does it find that path alone? The composer offers both while it's empty
  (Install path only in a file that has Run 68); `start` with `test` and no prompt runs one (`alto bakeoff start --test install`, `--test discover`). Runs have no
  model API key, so an install-path run ends when the app builds.
- **A base** (`runner/base.sh`): a repository base is untrusted like any run's files. It is fetched in a container of
  the run's own, behind its firewall, as `node` with no capabilities and no token, under the same 5-minute timer: git
  speaks https alone, fetches the one commit with no tags or submodules, runs no hook, and writes the files from a tar
  of the commit's tree, never a checkout, with a `.git` in it left out. A run's base goes in the first `log` call
  (`commit`). Only a runner that says it runs `base` runs claims one.
- **Play** (a convert run): Play on a finished run queues a run that makes its files an Alto app. Its agent also gets
  Alto's kit read-only at `/alto` (`runner/kit.ts`: the docs, the SDK and two example apps), and the app it leaves
  in `dist/` is packed and signed in a container of its own (`runner/sign.mjs`), for the run's page to open.
- **Craft runs** (`shared/craft.ts`, `runner/craft.ts`): pick Craft and Bakeoff hands the prompt to
  [Craft Anything](https://github.com/storytold/craft-anything), which studies a web address (or nothing) and has
  Claude Code rebuild it. Clean room (what a visitor sees) is the default; Deep reads the target's own code. It runs on
  this computer's runner, which drives `craft-anything-cli mcp` in the run's container (the image has it and
  Chromium), shows its four steps, turns its questions and approvals into cards you answer on the page, keeps its check
  pictures, and on Ready signs the site it built as an Alto app you can open.
- **The key proxy** (`runner/keyproxy.ts`): a craft run's builder studies a site anyone can name, which can steer it, so
  it holds no credential. Its Claude Code reaches Claude through a proxy in the runner, with a token good for that run
  alone, and the run's firewall opens only the proxy's port on host.docker.internal. Craft runs need `ANTHROPIC_API_KEY`
  in the runner's environment, a key in a Console workspace of its own with a monthly spend limit; without it they fail
  at once. `BAKEOFF_RUN_TOKENS` is each craft run's budget, 2,000,000 unless set, in input tokens' worth: input, cache
  writes, output at five times (Anthropic's price for it), and cache reads at a tenth (5-minute cache writes at 1.25
  times, 1-hour ones twice, a Haiku prompt past 100,000 tokens five times, every step of a compacting request, and a count_tokens request, or one Anthropic refuses for itself, a
  token per 30 bytes of it), as each answer reports them (no real run has been measured against it yet; tune it after
  the first). A request reserves what it could cost before it goes, less what the run's largest cache read says it will
  likely read from cache again, and one cut off before Anthropic reports its usage counts its whole prompt, as
  Anthropic's free count_tokens counts it. With four requests of a run in flight at once, a hostile run can still end up
  to about four uncached prompts past its budget, so the Console workspace's limit is the hard cap. A run that uses its
  budget up is stopped and fails, and the proxy refuses its builder from then on. It also takes only Opus 5.5 and Haiku
  5.5, which a craft run's Claude Code is pinned to (a subagent it asks for as Sonnet or Fable runs on Opus). It passes
  on only the betas Claude Code sends on a craft run and drops any other (one may bill past what the body shows, as
  message threads do); it paces a run's requests (a burst of 20, then one a second), and ends a run whose builder sends
  three requests Claude Code never would. Build and convert runs, and Antigravity's sign-in, still hold the agent's own subscription credential in a
  container with the internet open. Any editor, or an agent with the editor role over MCP, can start or play a run, so
  they can read the runner operator's credential; and a build run can leave a `CLAUDE.md` or `.claude/` that the
  convert run made from it picks up (`runner/seed.mjs` copies every file).

**Alto Cloud's runner** takes the craft runs queued for Alto Cloud (`runner/cloud.ts`), one at a time; run more of
its containers to take more at once. It runs only Clean room crafts of a web address and fails anything else at once.
Claude Code there is paid from an API key, never anyone's Claude subscription, and the runner won't start with
`CLAUDE_CODE_OAUTH_TOKEN` set. The key never reaches a run: the runner's key proxy holds it, as on a Mac, and counts
each run's tokens against `BAKEOFF_RUN_TOKENS` (2,000,000) from Anthropic's own answers. Give the key a Console
workspace of its own with a monthly spend limit, the one limit nothing on the host can get past; with
`ANTHROPIC_BASE_URL` set, runs go through that gateway instead, which must be https, hold its own spend limit, and
check `ANTHROPIC_API_KEY`: a run's requests leave from the runner's address, so a gateway that takes them without the
key would let a run call it directly, past the key proxy and its budget. The runner won't start with a gateway and no
key. It stops each run past `BAKEOFF_RUN_MINUTES` (30). A run runs as the image's user `bakeoff`, behind the runner
(root), and the firewall limits how fast it opens connections, which needs a Linux kernel with netfilter's `owner`,
`conntrack`, `limit` and `multiport` matches, for IPv4 and IPv6 (the IPv6 rules load even with IPv6 off); without them
the container stops as it starts. The firewall refuses private addresses only: the host must not offer services on its
public address to its containers, or that address goes in firewall.sh too.
Build its image with `pnpm exec vite build -c apps/bakeoff/runner/vite.config.ts && docker build --target cloud -t bakeoff-cloud-runner apps/bakeoff/runner`,
then on a container host, with the key in the environment, start as many as should run at once, each with a name and
a sign-in of its own:

```sh
for n in 1 2; do
  docker run -d --name bakeoff-cloud-$n --restart unless-stopped --cap-add NET_ADMIN --cap-add SYS_RESOURCE --oom-score-adj -1000 --memory 2g --pids-limit 2500 --tmpfs /dev/shm:size=64m,nr_inodes=4096 --tmpfs /tmp:size=512m,nr_inodes=65536 --tmpfs /var/tmp:size=512m,nr_inodes=65536 --sysctl net.ipv6.conf.all.disable_ipv6=1 --sysctl kernel.shm_rmid_forced=1 --log-opt max-size=50m --log-opt max-file=3 -e BAKEOFF_RUNNER_NAME=appos-cloud-$n -e BAKEOFF_RUN_UID=$((2000 + n)) -e ANTHROPIC_API_KEY -e ANTHROPIC_BASE_URL -e BAKEOFF_RUN_MINUTES -e BAKEOFF_RUN_TOKENS -e BAKEOFF_MIN_FREE_MB -v bakeoff-cloud-$n:/data -v bakeoff-runs-$n:/var/lib/bakeoff bakeoff-cloud-runner --kind cloud <the Bakeoff file's CLI URL>
done
```

On its first start each signs in as the Alto CLI does: `docker logs bakeoff-cloud-1` shows the link and code to
approve, and the sign-in stays in its own `bakeoff-cloud-1` volume. `BAKEOFF_RUNNER_NAME` must stay the same across
restarts (a claim fails the runs its name left running under the same sign-in) and differ between containers. So must `BAKEOFF_RUN_UID`
(2000 to 59999), the uid the container's run user takes, which no other container or user on the host may have: the
kernel counts a uid's processes and other limits across the host, so runs sharing one would share them. `--memory 2g`
and `--pids-limit 2500` are a start for one run, a Chromium and a Claude Code and at most 2,048 processes (cloud.ts caps
the run user); check `docker stats` on the first runs. Each run can hold about 3,250 of the host's connection-tracking
entries (its burst of 250, then 25 a second for the 2 minutes a connection may wait), so keep the containers times
3,250 well under the host's `net.netfilter.nf_conntrack_max`. The runner stays out of the kernel's way
(`--oom-score-adj -1000`) and puts the run behind it, which `SYS_RESOURCE` lets it make stick. Leave out `--cpus`: a
quota throttles the runner along with the run that used it up. The sized tmpfs at /dev/shm, /tmp and /var/tmp, the
only folders a run shares with the runner and can write, keep it from parking memory or filling the disk there (the
image's Chromium doesn't use /dev/shm); their inode caps (`nr_inodes`) keep it from taking the host's kernel memory
with empty files, which no container limit counts, and the runner won't start without them. Run folders are in
`/var/lib/bakeoff`, on a volume of its own (`bakeoff-runs-$n`; size it for a run, so a run can't fill the host's
disk); the runner claims nothing while less than `BAKEOFF_MIN_FREE_MB` (2,048), or a twentieth of its inodes, is free
there, and stops a run that takes it below that.

What's left: the containers share the host's kernel, so a run can still press on what the kernel holds for the whole
host (its memory, its tables, its locks) past the limits above. Before Alto Cloud runs crafts for anyone, run each
runner in a microVM (Firecracker or Kata Containers, say), with a kernel of its own.

In the App Store. Release: `pnpm app publish bakeoff` has Mint sign it and uploads it.
Install: `https://appos.assistant-ui.workers.dev/?install=/apps/bakeoff/bakeoff.wbn`.
