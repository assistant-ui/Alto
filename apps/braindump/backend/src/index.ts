import { fileEvents } from "@alto-os/sdk/statewire";
import { Once } from "alto-ui/once-host";
import { brainDumpHost, Store } from "./host";
import { statewireApp } from "../../../shared/statewire-app";

export const BrainDump = statewireApp((query, sql, atomic) => ({ store: new Store(query), once: new Once(query), events: fileEvents(sql), atomic }), brainDumpHost);
