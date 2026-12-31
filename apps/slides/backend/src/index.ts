import { fileEvents } from "@alto-os/sdk/statewire";
import { slidesHost } from "./host";
import { Store } from "./store";
import { statewireApp } from "../../../shared/statewire-app";

export const Slides = statewireApp((query, sql, atomic) => ({ deck: new Store(query), events: fileEvents(sql), atomic }), slidesHost);
