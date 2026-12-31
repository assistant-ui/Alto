import { frameHost, Store } from "./host";
import { statewireApp } from "../../../shared/statewire-app";

export const Frame = statewireApp((query, _sql, atomic) => ({ nodes: new Store(query), atomic }), frameHost);
