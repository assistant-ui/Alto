import { alto } from "@alto-os/sdk";
import { Button, cn, ConfirmButton, Input, Popover, PopoverContent, PopoverTrigger } from "alto-ui";
import { ChevronDown, Code, Copy, Download, KeyRound, Terminal } from "lucide-react";
import { useState, useSyncExternalStore, type ReactNode } from "react";
import { type GitToken } from "./server";
import { downloadBundle } from "./import-export";
import { openView } from "./navigation";
import { render } from "./render";
import { otherHost, server, worker } from "./repository";
import { copy, fail, say, waitFor } from "./say";
import { eachPerson, redraw, samePerson, subscribe } from "./state";
import { Box, BOX, BOX_BODY, IconButton, ITEM, LIST, META, NARROW, NOTE, PAGE_TITLE, POP_ITEM, POP_LABEL, POP_RULE, When } from "./ui";

/** Open to git from the web (alto.requestOpenWeb()), and its address once it has one. */
export let openWeb: { url?: string; since: number } | null = null;
type FreshToken = Pick<GitToken, "id" | "name"> & { token: string };
/** The tokens just made, each shown once, the last answered first: more than one where an answer came late. The next request takes them away. */
let fresh: FreshToken[];
eachPerson(() => void (fresh = []));
/** Shown at once, not with the page: that waits for the server, and stays as it was offline. */
function setFresh(tokens: FreshToken[]) {
  fresh = tokens;
  redraw();
}
const useFresh = () => useSyncExternalStore(subscribe, () => fresh);

function FreshTokens() {
  return useFresh().map(({ id, name, token }) => (
    <div key={id} className="grid gap-2 rounded-xl bg-emerald-500/10 p-3">
      <p className="font-medium break-words">{name}</p>
      <div className="flex items-center gap-2">
        <code aria-label={`New token ${name}`} className="min-w-0 flex-1 font-mono text-meta break-all">
          {token}
        </code>
        <Button variant="outline" size="sm" onClick={() => void copy(token, "token")}>
          <Copy />
          Copy
        </Button>
      </div>
      <p className={NOTE}>Copy it now: it isn't shown again.</p>
    </div>
  ));
}

/** Which of the listed tokens is the one shown above: two may have one name. */
const ShownAbove = ({ id }: { id: string }) => (useFresh().some((t) => t.id === id) ? " · shown above" : null);

/** The clone address again: renaming or moving the file changes it. */
export async function readOpenWeb() {
  const info = worker && !otherHost ? await worker.info().catch(() => null) : null;
  if (info) openWeb = info.openWeb ?? null;
  if (openWeb && !openWeb.url) {
    // Open but no address yet (no handle until Home claims one): asking again claims the caller's, with no prompt.
    const again = await alto.requestOpenWeb().catch(() => null);
    if (again?.url) openWeb = { ...openWeb, url: again.url };
  }
}

export const slugOf = (name: string) => name.replace(/[^\w.-]+/g, "-").replace(/^-+|-+$/g, "").toLowerCase() || "repository";
/** The file's address plus .git (the platform's; its name and folders percent-encoded). */
export const cloneUrl = () => openWeb?.url;

/** `git clone <url>`, naming the folder when git would keep a name's %20s in it. */
function cloneCommand(url: string) {
  const last = url.slice(url.lastIndexOf("/") + 1).replace(/\.git$/, "");
  if (!last.includes("%")) return `git clone ${url}`;
  let name = last;
  try {
    name = decodeURIComponent(last);
  } catch {
    /* as it is */
  }
  return `git clone ${url} ${slugOf(name)}`;
}

/** Why there is no clone URL, when the repository is on the server. */
function noCloneUrl(): string {
  if (otherHost) return "Git reaches repositories in the Alto cloud by their address. This one is on another host, which has no addresses yet.";
  if (openWeb) return "It gets its address when its owner next opens Alto Home.";
  return "Not open to git from the web yet.";
}

export function CloneMenu() {
  const url = cloneUrl();
  const [open, setOpen] = useState(false);
  const run = (fn: () => void) => () => (setOpen(false), fn());
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button size="sm" aria-label="Clone">
          <Code />
          <span className="max-sm:hidden">Clone</span>
          <ChevronDown className="opacity-70" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" aria-label="Clone with git" className="w-80">
        <p className={cn(POP_LABEL, "flex items-center gap-1.5")}>
          <Terminal className="size-4" />
          Clone with git
        </p>
        <div className="grid gap-1.5 px-1.5 pb-1.5">
          {url ? (
            <>
              <div className="flex gap-1">
                <Input readOnly value={url} aria-label="Clone address" spellCheck={false} className="h-control font-mono text-meta" onFocus={(e) => e.target.select()} />
                <IconButton icon={Copy} label="Copy the clone address" onClick={() => void copy(url, "clone address")} />
              </div>
              <p className={NOTE}>Git asks for a password: use a git access token.</p>
            </>
          ) : (
            <p className={NOTE}>{server ? noCloneUrl() : "This repository is only on this device."}</p>
          )}
        </div>
        {!otherHost && (
          <button type="button" className={POP_ITEM} onClick={run(() => openView("clone"))}>
            {server ? "Clone settings and tokens" : "Move it to the server to clone it"}
          </button>
        )}
        <div className={POP_RULE} />
        <button type="button" className={POP_ITEM} title="Every branch as a git bundle: git clone it anywhere" onClick={run(() => void downloadBundle())}>
          <Download />
          Download bundle
        </button>
      </PopoverContent>
    </Popover>
  );
}

// --- Clone

async function makeClonable() {
  try {
    const answer = await alto.requestOpenWeb();
    if (!answer.open) return say("It stays closed to git from the web.");
    openWeb = { ...(answer.url ? { url: answer.url } : {}), since: Date.now() };
    await render();
  } catch (e) {
    fail(e);
  }
}

const Code_ = ({ children, label }: { children: ReactNode; label?: string }) => (
  <code aria-label={label} className="inline-code break-all">
    {children}
  </code>
);

/** A list that wasn't read is not an empty one. */
const Unread = ({ children }: { children: string }) => (
  <div role="alert" className="flex flex-wrap items-center gap-2">
    <p className={NOTE}>{children}</p>
    <Button variant="secondary" size="sm" onClick={() => void render()}>
      Try again
    </Button>
  </div>
);

export async function cloneView(): Promise<ReactNode> {
  const title = <h2 className={PAGE_TITLE}>Clone with git</h2>;
  const bundleHint = (
    <p className={NOTE}>
      Download it as a git bundle (Code → Clone → Download bundle) and <Code_>git clone</Code_> the file.
    </p>
  );
  if (otherHost)
    return (
      <section aria-label="Clone" className={NARROW}>
        {title}
        <Box className={cn(BOX_BODY, "grid gap-3")}>
          <p>{noCloneUrl()}</p>
          {bundleHint}
        </Box>
      </section>
    );
  if (!server)
    return (
      <section aria-label="Clone" className={NARROW}>
        {title}
        <Box className={cn(BOX_BODY, "grid gap-3")}>
          <p>This repository is only on this device. Open it signed in to Alto and it moves to the server, where you can make it clonable with git.</p>
          <p className={NOTE}>
            Or download it as a git bundle (Code → Clone → Download bundle) and <Code_>git clone</Code_> the file.
          </p>
        </Box>
      </section>
    );
  const [refs, tokens] = await Promise.all([server.refs(), server.tokens().catch(() => undefined), readOpenWeb()]);
  // The owner also sees everyone else's tokens, by name, to revoke a person's all at once.
  const isOwner = refs.role === "owner";
  const [people, profiles] = await Promise.all([isOwner ? server.peoplesTokens().catch(() => undefined) : [], isOwner && worker ? worker.profiles().catch(() => []) : []]);
  const nameOf = (user: string) => profiles.find((p) => p.id === user)?.name ?? "Someone";
  const url = cloneUrl();
  return (
    <section aria-label="Clone" className={NARROW}>
      {title}
      <Box className={cn(BOX_BODY, "grid gap-3")}>
        {url ? (
          <div className="flex items-center gap-2 rounded-control bg-muted px-3 py-2">
            <code aria-label="Clone URL" className="min-w-0 flex-1 font-mono text-meta break-all">
              {url}
            </code>
            <Button variant="outline" size="sm" onClick={() => void copy(url, "clone URL")}>
              <Copy />
              Copy
            </Button>
          </div>
        ) : openWeb ? (
          <p>{noCloneUrl()}</p>
        ) : (
          <p>Only you and the people you share it with in Alto reach this repository. To clone and push it with git from any computer, open it to the web.</p>
        )}
        {url && (
          <p className={NOTE}>
            <Code_>{cloneCommand(url)}</Code_> asks for a password: give it a token from below. Any user name works.
          </p>
        )}
        {url && (
          <p className={NOTE}>
            It is the file's address. Rename or move the file and it changes: then run <Code_>{"git remote set-url origin <new URL>"}</Code_> in your clones.
          </p>
        )}
        {!url &&
          !openWeb &&
          (refs.role === "owner" ? (
            <div>
              <Button onClick={() => void makeClonable()}>Make clonable</Button>
            </div>
          ) : (
            <p className={NOTE}>Ask its owner to make it clonable.</p>
          ))}
      </Box>
      <h3 className="mt-2 text-title">Git access tokens</h3>
      <p className={NOTE}>{`Yours, for this repository. A token can ${refs.role === "viewer" ? "fetch" : "fetch and push"} until you revoke it or lose access to the file.`}</p>
      <form
        className="flex gap-2"
        onSubmit={async (e) => {
          e.preventDefault();
          const name = (e.currentTarget.elements.namedItem("token") as HTMLInputElement).value.trim() || "git";
          const answered = waitFor("token", `Making ${name}…`);
          if (!answered) return;
          setFresh([]);
          const still = samePerson();
          try {
            const { id, name: named, token } = await server!.createToken(name);
            // Made for who asked: it is in their list, to revoke.
            if (!still()) return;
            setFresh([{ id, name: named, token }, ...fresh]);
            say(`Made ${name}.`);
            await render();
          } catch (err) {
            if (!still()) return;
            fail(err);
            // It may be made all the same, with its answer lost: listed, it can be revoked. Offline, the page stays as it was.
            if (await server!.tokens().catch(() => undefined)) await render();
          } finally {
            answered();
          }
        }}
      >
        <Input name="token" placeholder="Name it, like laptop" aria-label="Token name" maxLength={60} className="h-control-lg flex-1" />
        <Button type="submit" variant="outline" size="lg">
          <KeyRound />
          Create token
        </Button>
      </form>
      <FreshTokens />
      {!tokens ? (
        <Unread>Your tokens couldn't be read.</Unread>
      ) : tokens.length ? (
        <ul aria-label="Git access tokens" className={cn(BOX, LIST)}>
          {tokens.map((t) => (
            <li key={t.id} className={ITEM}>
              <span className="grid min-w-0 flex-1 gap-1">
                <span className="flex items-center gap-2 font-medium">
                  <KeyRound className="size-4 text-muted-foreground" />
                  {t.name}
                </span>
                <span className={META}>
                  Made <When ms={t.created} /> · {t.used ? <>used <When ms={t.used} /></> : "not used yet"}
                  <ShownAbove id={t.id} />
                </span>
              </span>
              <ConfirmButton
                ask="Revoke?"
                onConfirm={() =>
                  void (async () => {
                    await server!.revokeToken(t.id);
                    setFresh(fresh.filter((f) => f.id !== t.id));
                    await render();
                  })().catch(fail)
                }
              >
                Revoke
              </ConfirmButton>
            </li>
          ))}
        </ul>
      ) : (
        <p className={NOTE}>No tokens yet.</p>
      )}
      {!people && (
        <>
          <h3 className="mt-2 text-title">Other people's tokens</h3>
          <Unread>Other people's tokens couldn't be read.</Unread>
        </>
      )}
      {people && people.length > 0 && (
        <>
          <h3 className="mt-2 text-title">Other people's tokens</h3>
          <ul aria-label="Other people's tokens" className={cn(BOX, LIST)}>
            {people.map((p) => (
              <li key={p.user} className={ITEM}>
                <span className="grid min-w-0 flex-1 gap-1">
                  <span className="font-medium break-all">{nameOf(p.user)}</span>
                  <span className={META}>{`${p.tokens} ${p.tokens === 1 ? "token" : "tokens"} · `}{p.used ? <>used <When ms={p.used} /></> : "not used yet"}</span>
                </span>
                <ConfirmButton
                  ask="Revoke all?"
                  onConfirm={() =>
                    void (async () => {
                      await server!.revokeTokensOf(p.user);
                      await render();
                    })().catch(fail)
                  }
                >
                  Revoke all
                </ConfirmButton>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
