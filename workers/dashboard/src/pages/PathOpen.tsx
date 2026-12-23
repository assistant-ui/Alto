import { useEffect, useState } from "react";
import { SkeletonWait } from "../components/SkeletonReveal";
import { useLocation, useNavigate } from "react-router";
import { CloudError, resolvePath, useAccount } from "../lib/cloud";
import { signIn } from "../lib/sign-in";
import { isAddress } from "../lib/shell-paths";
import { splitAddress, tabAt } from "../lib/file-addresses";
import { cleanAppPath, withParam } from "../lib/app-url";
import { AppRoute } from "./AppView";
import { pageWait, shareOpen } from "../components/looks";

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
// the live file and opens it in a tab. The path is only an address: rename or move the file and it changes.
export function PathOpen() {
  const { pathname, search, hash } = useLocation();
  const navigate = useNavigate();
  const account = useAccount();
  const [error, setError] = useState<string | null>(null);
  // An open cloud file's own address (src/lib/file-addresses.ts): its tab.
  const tab = tabAt(pathname)?.id;
  const address = !tab && isAddress(pathname);

  useEffect(() => {
    if (!address || account.status !== "signed-in") return;
    let dead = false;
    const { address: at, page } = splitAddress(pathname);
    // The app's page, its query (but the shell's side) and hash: the file opens on it (ShareOpen).
    const rest = withParam(search, "side", undefined);
    const startPage = page || rest || hash ? cleanAppPath(`${page ?? "/"}${rest}${hash}`) : undefined;
    // An address encoded twice (the shell's own URLs were, for a while): the address it was meant to be.
    const once = /%25[0-9a-f]{2}/i.test(at) ? decodedOnce(at) : undefined;
    resolvePath(at)
      .catch((e: unknown) => (once && e instanceof CloudError && e.code === "not-found" ? resolvePath(once) : Promise.reject(e)))
      .then(
        (f) => {
          if (dead) return;
          navigate(`/a/${encodeURIComponent(f.app)}/${encodeURIComponent(f.id)}${f.hash ? `?h=${f.hash}` : ""}`, { replace: true, state: { address: true, page: startPage } });
        },
        (e: unknown) => {
          if (dead) return;
          setError(e instanceof CloudError && e.code === "not-found" ? "Nothing is at this address, or it isn't shared with you." : e instanceof Error ? e.message : String(e));
        },
      );
    return () => {
      dead = true;
    };
  }, [address, account.status, pathname, search, hash, navigate]);

  if (tab) return <AppRoute tab={tab} />;
  // A wrong address: a page Alto doesn't have, or a handle alone.
  if (!address) {
    return (
      <div className={shareOpen} role="alert">
        <h2>Nothing is here</h2>
        <p>Alto has no page at this address.</p>
        <button type="button" onClick={() => navigate("/", { replace: true })}>
          Go to Home
        </button>
      </div>
    );
  }
  if (account.status === "signed-out") {
    return (
      <div className={shareOpen} role="alert">
        <h2>Sign in to open this file</h2>
        <p>Files open for the people they're shared with.</p>
        <button type="button" onClick={() => signIn()}>
          Sign in
        </button>
      </div>
    );
  }
  if (account.status === "unavailable" || error) {
    return (
      <div className={shareOpen} role="alert">
        <h2>Can't open this file</h2>
        <p>{error ?? (account.status === "unavailable" && account.unreachable ? "Alto can't reach the cloud right now. Try again in a moment." : "The Alto cloud is not available here.")}</p>
      </div>
    );
  }
  return (
    <SkeletonWait label="Opening the file" className={pageWait} />
  );
}
