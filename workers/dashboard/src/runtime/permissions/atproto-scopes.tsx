// What an app may do with the person's Atmosphere account, as a list (atproto-words.ts), for the permission prompt and
// Settings. It asks the cloud what each permission set holds.
import { useEffect, useState } from "react";
import { atprotoLines } from "./atproto-words";
import type { ExpandedSet } from "../../../../cloud/integrations/connections/atproto-sets";
import { atprotoSets, loadCloudProvider, onCloudConnectionsChanged } from "../../account/connections/connections-account";
import { settingsHint } from "../../components/looks";

/**
 * What the app may do, line by line, each permission set with its publisher's words. `className`: around the list.
 * `plain`: paragraphs, not a list, inside a list that styles every item of its own (Settings' grants).
 */
export function AtprotoScopeList({ scopes, className = "", plain = false }: { scopes: readonly string[]; className?: string; plain?: boolean }) {
  const [sets, setSets] = useState<Record<string, ExpandedSet>>({});
  const [unread, setUnread] = useState(false);
  const key = scopes.join(" ");
  useEffect(() => {
    let live = true;
    void atprotoSets([...scopes]).then(
      (s) => live && setSets(s),
      () => live && setUnread(true),
    );
    return () => {
      live = false;
    };
  }, [key]);
  const List = plain ? "div" : "ul";
  const Item = plain ? "p" : "li";
  return (
    <div className={className}>
      <List className={`m-0 grid gap-1.5 ${plain ? "" : "pl-5 list-disc"}`}>
        {atprotoLines(scopes, sets).map((line) => (
          <Item key={line.key} className="m-0 break-words">
            {line.text}
            {line.set && (
              <>
                {" "}
                <span className="text-muted-foreground">from {line.set.from}</span>
                {line.set.detail && <span className="block text-muted-foreground">{line.set.detail}</span>}
                {line.set.parts.length > 0 && <span className="block">{line.set.parts.join(". ")}.</span>}
                {line.set.left.includes("space") && <span className="block text-muted-foreground">Leaves out private spaces, which Alto doesn't support yet.</span>}
                {unread && !line.set.parts.length && <span className="block text-muted-foreground">Couldn't load what this set holds.</span>}
              </>
            )}
          </Item>
        ))}
      </List>
    </div>
  );
}

/** Under an app's Atmosphere account grant in Settings: what the person allowed it, as the account keeps it. */
export function AtprotoGrantRow({ did }: { did: string }) {
  const [scopes, setScopes] = useState<string[]>([]);
  useEffect(() => {
    const load = () => void loadCloudProvider("atproto").then((p) => setScopes(p?.apps[did]?.allowed ? p.apps[did].scopes : []), () => setScopes([]));
    load();
    return onCloudConnectionsChanged(load);
  }, [did]);
  if (!scopes.length) return null;
  return (
    <li>
      <AtprotoScopeList scopes={scopes} className={`${settingsHint} w-full`} plain />
    </li>
  );
}
