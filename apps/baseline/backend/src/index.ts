import { fileEvents } from "@alto-os/sdk/statewire";
import { Once } from "alto-ui/once-host";
import { baselineHost, Store } from "./host";
import { statewireApp } from "../../../shared/statewire-app";

export const Baseline = statewireApp((query, sql, atomic) => ({ once: new Once(query), notes: new Store(query), events: fileEvents(sql), atomic }), baselineHost);
