import { fileEvents } from "@alto-os/sdk/statewire";
import { ticTacToeHost, Store } from "./host";
import { statewireApp } from "../../../shared/statewire-app";

export const TicTacToe = statewireApp((query, sql) => ({ game: new Store(query), events: fileEvents(sql) }), ticTacToeHost);
