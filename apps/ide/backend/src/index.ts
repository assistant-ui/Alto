import { fileEvents } from "@alto-os/sdk/statewire";
import { ideHost, Store } from "./host";
import { statewireApp } from "../../../shared/statewire-app";

export const IDE = statewireApp((query, sql) => ({ files: new Store(query), events: fileEvents(sql) }), ideHost);
