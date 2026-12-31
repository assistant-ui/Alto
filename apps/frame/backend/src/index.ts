import { frameHost, Store } from "./host";
import { statewireApp } from "../../../shared/statewire-app";

export const Frame = statewireApp((query) => new Store(query), frameHost);
