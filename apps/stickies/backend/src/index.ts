import { fileEvents } from "@alto-os/sdk/statewire";
import { stickiesHost, Store } from "./host";
import { statewireApp } from "../../../shared/statewire-app";

export const Stickies = statewireApp((query, sql, atomic) => ({ notes: new Store(query), events: fileEvents(sql), atomic }), stickiesHost);
