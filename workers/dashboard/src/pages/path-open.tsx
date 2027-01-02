import { missed, OpeningWait, useOpeningRetry } from "../files/opening/retry";
import { useEffect, useRef, useState } from "react";
import { NothingHere } from "../components/nothing-here";
import { SkeletonWait } from "../components/skeleton-reveal";
import { useLocation, useNavigate } from "react-router";
import { appToken, isUnread, loadAccount, UNREAD_WORDS, useAccount } from "../account/session";
import { CloudError } from "../platform/cloud/request";
import { committedMoves } from "../apps/updates/identities";
import { lostAt, noteOpened, startAsLast } from "../files/opening/last-opened";
import { signIn } from "../account/sign-in/sign-in";
import { handleAt, isAddress } from "../shell/shell-paths";
import { splitAddress, tabAt } from "../shell/tabs/navigation/addresses";
import { cleanAppPath, withParam } from "../shell/tabs/navigation/location";
import { AppRoute } from "../shell/tabs/app-route";
import { Person } from "./person";
import { pageWait, shareOpen } from "../components/looks";
import { useCloudSignIn } from "../account/identity/host-accounts";
import { CLOUD_NAME } from "../../../../packages/protocol/src/live-workers";
import { resolvePath } from "../files/listing/cloud-tree";

/** `path` with each segment decoded once; undefined when one isn't valid percent-encoding. */
function decodedOnce(path: string): string | undefined {
  try {
    return path.split("/").map(decodeURIComponent).join("/");
  } catch {
    return undefined;
  }
}

// A file's address: /<owner's handle>/<folders>/<name>[.<extension>].
//
// The host resolves it for the signed-in person: only someone the file is shared with (or its owner) gets an
// answer; anyone else gets the same "nothing here" as for a path that names nothing. The file then opens like
// a share link without a key (/a/<DID>/<id>?h=<build>): ShareOpen gets the app if this device lacks it, makes
// the live file and opens it in a tab. What follows a file's address there is the app's page too, without the "/-" the
// address bar has before one: a program finds it there, and writes such links (TraceHub's in commits). The path is
// only an address: rename or move the file and it changes.
// A handle alone is the person's page.
export function PathOpen() {
  const { pathname, search, hash } = useLocation();
  const navigate = useNavigate();
  const account = useAccount();
  const { named, signInLabel } = useCloudSignIn();
  const [error, setError] = useState<string | null>(null);
  const { wait, notice, done } = useOpeningRetry(pathname);
  const [attempt, setAttempt] = useState(0);
  // An open cloud file's own address: its tab.
  const tab = tabAt(pathname)?.id;
  const address = !tab && isAddress(pathname);

  // ShareOpen reads this public list next where the app isn't here: the browser has it by then.
  useEffect(() => {
    if (address) void committedMoves().catch(() => {});
  }, [address]);
  const { address: at, page } = splitAddress(pathname);
  // The app's page, its query (but the shell's side) and hash: the file opens on it (ShareOpen).
  const rest = withParam(search, "side", undefined);
  const startPage = page || rest || hash ? cleanAppPath(`${page ?? "/"}${rest}${hash}`) : undefined;
  // The file it was the last time starts meanwhile.
  const again = useRef<ReturnType<typeof startAsLast>>(undefined);
  useEffect(() => {
    if (!address) return;
    const start = (again.current = startAsLast(at, startPage));
    return () => start.stop();
  }, [address, at, startPage]);
  useEffect(() => {
    if (!address || account.status !== "signed-in") {
      done();
      return;
    }
    setError(null);
    let dead = false;
    // An address encoded twice (the shell's own URLs were, for a while): the address it was meant to be.
    const once = /%25[0-9a-f]{2}/i.test(at) ? decodedOnce(at) : undefined;
    resolvePath(at, !page)
      .catch((e: unknown) => (once && e instanceof CloudError && e.code === "not-found" ? resolvePath(once, !page) : Promise.reject(e)))
      .then(
        (f) => {
          if (dead) return;
          // Started again at once, the file would be on another page than this one.
          if (!f.page) noteOpened(at, { did: f.app, actor: f.id });
          again.current?.opens(f.id);
          // The file is theirs to open, and every call to it goes with the app's token: asked for while the app is got.
          void appToken(f.app).catch(() => {});
          navigate(`/a/${encodeURIComponent(f.app)}/${encodeURIComponent(f.id)}${f.hash ? `?h=${f.hash}` : ""}`, { replace: true, state: { address: true, page: f.page ? cleanAppPath(`${f.page}${rest}${hash}`) : startPage, asked: { app: f.app, id: f.id, at: Date.now() } } });
        },
        async (e: unknown) => {
          if (dead) return;
          if (missed(e)) return wait(() => setAttempt((n) => n + 1), e.message);
          done();
          const lost = e instanceof CloudError && e.code === "not-found" ? await lostAt(at) : undefined;
          if (dead) return;
          again.current?.stop();
          if (lost) return navigate(`/apps/${lost}`, { replace: true });
          if (e instanceof CloudError && e.code === "not-found") noteOpened(at, undefined);
          setError(e instanceof CloudError && e.code === "not-found" ? "Nothing is at this address, or it isn't shared with you." : e instanceof Error ? e.message : String(e));
        },
      );
    return () => {
      dead = true;
    };
  }, [address, account.status, at, page, rest, hash, startPage, navigate, attempt, wait, done]);

  if (tab) return <AppRoute tab={tab} />;
  const person = handleAt(pathname);
  if (person) return <Person handle={person} />;
  // A wrong address: a page Alto doesn't have.
  if (!address) return <NothingHere>Alto has no page at this address.</NothingHere>;
  if (account.status === "signed-out") {
    return (
      <div className={shareOpen} role="alert">
        <h2>Sign in to open this file</h2>
        <p>{named && `It's on ${CLOUD_NAME}. `}Files open for the people they're shared with.</p>
        <button type="button" onClick={() => signIn()}>
          {signInLabel}
        </button>
      </div>
    );
  }
  if (isUnread(account)) return <WaitingForAccount />;
  if (account.status === "unavailable" || error) {
    return (
      <div className={shareOpen} role="alert">
        <h2>Can't open this file</h2>
        <p>{error ?? "The Alto cloud is not available here."}</p>
        {error && (
          <button type="button" onClick={() => (setError(null), setAttempt((n) => n + 1))}>
            Try again
          </button>
        )}
      </div>
    );
  }
  return notice || (
    <SkeletonWait label="Opening the file" className={pageWait} />
  );
}

// loadAccount already schedules the next read for every page that needs the sign-in.
function WaitingForAccount() {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setSlow(true), 3000);
    return () => clearTimeout(timer);
  }, []);
  return slow ? <OpeningWait text={UNREAD_WORDS} retry={() => void loadAccount(true)} /> : <SkeletonWait label="Opening the file" className={pageWait} />;
}
