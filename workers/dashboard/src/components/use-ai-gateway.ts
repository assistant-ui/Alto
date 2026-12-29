// The person's AI gateway app (packages/app-bundle/src/app-roles.ts), as Alto's own lines name it: it serves every app's AI calls with its own
// keys and counts what they use, so the daily limits kept in Alto hold for none of them.
import { useEffect, useState } from "react";
import { aiGatewayName } from "../lib/ai-instead";
import { onAppsChanged } from "../apps/records/store";
import { useAccount } from "../account/session";
import { onRolesChanged } from "../account/roles-account";

/** Its name; null when Alto serves the calls itself (signed out always); undefined while that isn't known. */
export function useAiGateway(): string | null | undefined {
  const { status } = useAccount();
  const [name, setName] = useState<string | null>();
  useEffect(() => {
    if (status !== "signed-in") return setName(status === "loading" ? undefined : null);
    let live = true;
    const load = async () => {
      const now = await aiGatewayName();
      if (live && now !== undefined) setName(now);
    };
    void load();
    const off = [onRolesChanged(() => void load()), onAppsChanged(() => void load())];
    return () => {
      live = false;
      for (const stop of off) stop();
    };
  }, [status]);
  return name;
}
