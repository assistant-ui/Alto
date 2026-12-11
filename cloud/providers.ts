// The provider table (cloud/connections.ts): each service appOS connects people to with its own OAuth client. A
// connection's id for an app is the provider's name here.
import type { Provider } from "./connections";
import { github } from "./github";

export const PROVIDERS: Record<string, Provider> = { github };

export const providerOf = (id: string): Provider | undefined => (Object.hasOwn(PROVIDERS, id) ? PROVIDERS[id] : undefined);
