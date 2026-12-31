import { fileEvents } from "@alto-os/sdk/statewire";
import { sheetsHost, Store } from "./host";
import { statewireApp } from "../../../shared/statewire-app";

export const Sheets = statewireApp((query, sql, atomic) => ({ sheet: new Store(query), events: fileEvents(sql), atomic }), sheetsHost);
