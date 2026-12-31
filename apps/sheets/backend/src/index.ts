import { fileEvents } from "@alto-os/sdk/statewire";
import { sheetsHost, Store } from "./host";
import { statewireApp } from "../../../shared/statewire-app";

export const Sheets = statewireApp((query, sql) => ({ sheet: new Store(query), events: fileEvents(sql) }), sheetsHost);
