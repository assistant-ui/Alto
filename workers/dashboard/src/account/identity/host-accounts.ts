// The accounts this shell is signed in to, one list for the shell (Manage
// accounts, src/account/identity/accounts.tsx): the Alto Cloud sign-in (src/account/session.ts)
// and one account per other host (src/runtime/live-workers/saved-hosts.ts). Apps
// never see it, but for Alto's own file apps, which are told the first one's name, picture and host (files/library.ts
// allFiles): each file names its host, and the shell sends its requests with that host's credential.
import { useEffect, useState } from "react";
import { loadHosts, onHostsChanged, type SavedHosts } from "../../runtime/live-workers/saved-hosts";
import { CLOUD, CLOUD_NAME } from "../../lib/live-workers/model";
import { type Account, useAccount } from "../session";
import { useAccountShown } from "../../lib/person-here";

export interface ShellAccount {
  /** "cloud", or the host's name in file ids (its URL's host). */
  host: string;
  /** The host as people read it: "Alto Cloud", or its address. */
  hostLabel: string;
  /** Who: a name, an email, or the host when it said neither. */
  label: string;
  email?: string;
  image?: string;
  /** The person's id there, when the shell knows it (the Alto ID). */
  id?: string;
}

/** The signed-in accounts, the Alto Cloud first, then hosts in the order they were added. */
export function accountsOf(cloud: Account, saved: SavedHosts | null): ShellAccount[] {
  const out: ShellAccount[] = [];
  if (cloud.status === "signed-in") {
    const u = cloud.user;
    out.push({
      host: CLOUD,
      hostLabel: CLOUD_NAME,
      label: u.name ?? u.email ?? CLOUD_NAME,
      ...(u.email && u.name && { email: u.email }),
      ...(u.image && { image: u.image }),
      id: u.id,
    });
  }
  for (const h of saved?.hosts ?? []) {
    const a = h.account;
    out.push({
      host: h.id,
      hostLabel: h.id,
      label: a?.name ?? a?.email ?? h.id,
      ...(a?.email && a.name && { email: a.email }),
      ...(a?.picture && { image: a.picture }),
    });
  }
  return out;
}

/** The saved hosts, kept current; null until loaded. */
function useSavedHosts(): SavedHosts | null {
  const [saved, setSaved] = useState<SavedHosts | null>(null);
  useEffect(() => {
    const load = () => void loadHosts().then(setSaved);
    load();
    return onHostsChanged(load);
  }, []);
  return saved;
}

/** Every signed-in account, as it shows (useAccountShown), with the cloud's sign-in state and the saved hosts it came from. */
export function useAccounts(): { accounts: ShellAccount[]; cloud: Account; saved: SavedHosts | null } {
  const cloud = useAccount();
  const shown = useAccountShown();
  const saved = useSavedHosts();
  return { accounts: accountsOf(shown, saved), cloud, saved };
}

/**
 * How a page asks someone signed out for the Alto Cloud account. `named`: they have an account on another host, so an
 * account of theirs is there and "Sign in" alone doesn't say which one is missing: the words name Alto Cloud. Someone
 * with no account at all reads just "Sign in" (cloudWord does the same for errors).
 */
export function useCloudSignIn(): { named: boolean; signInLabel: string } {
  const { cloud, saved } = useAccounts();
  const named = cloud.status === "signed-out" && !!saved?.hosts.length;
  return { named, signInLabel: named ? `Sign in to ${CLOUD_NAME}` : "Sign in" };
}
