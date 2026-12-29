// The provider table (workers/cloud/integrations/connections/connections.ts): each service Alto connects people to in Settings. A connection's id for
// an app is the provider's name here.
import type { Provider } from "./connections";
import { atproto } from "./atproto";
import { github } from "./github";

export const PROVIDERS: Record<string, Provider> = { github, atproto };

export const providerOf = (id: string): Provider | undefined => (Object.hasOwn(PROVIDERS, id) ? PROVIDERS[id] : undefined);
