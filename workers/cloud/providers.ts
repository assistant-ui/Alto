// The provider table (workers/cloud/connections.ts): each service appOS connects people to in Settings. A connection's id for
// an app is the provider's name here.
import type { Provider } from "./connections";
import { atproto } from "./atproto";
import { google } from "./google";
import { github } from "./github";

export const PROVIDERS: Record<string, Provider> = { github, atproto, google };

export const providerOf = (id: string): Provider | undefined => (Object.hasOwn(PROVIDERS, id) ? PROVIDERS[id] : undefined);
