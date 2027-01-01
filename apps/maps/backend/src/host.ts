// Maps's Statewire host: who has the file open, for the page's Share pill, served by @alto-os/sdk/statewire's
// statewireFile (mapsHost). A file holds nothing else yet: the map is the same for everyone, and the places and lists a
// file keeps come with their commands (apps/maps/PLAN.md).
//
//   State   { here }   who has the file open (alto-ui/here-host)
//
// Hooks come from "react", which this package's build (apps/static-app.vite.ts) and scripts/app-stub.mjs read as tap's
// react-shim, so a hook inside the resource below runs as tap's.
import { resource } from "@assistant-ui/tap";
import { canWrite, statewireFile, type AltoClaims, type Sql } from "@alto-os/sdk/statewire";
import { useStatewireCommands, useStatewireState, type StatewireHost } from "statewire/host";
import { Here, type OpenIn } from "alto-ui/here-host";
import { useState } from "react";

export type State = { here: OpenIn[] };
export type Commands = Record<never, never>;

const MapsHost = resource(() => {
  const [state] = useStatewireState<State>(() => ({ here: [] }));
  const [here] = useState(() => new Here((now) => void (state.here = now)));
  const commands = useStatewireCommands({});
  return {
    state,
    commands,
    contextChanged: (_protocol: string, said: Readonly<Record<string, unknown>>, attach: StatewireHost.Attach) => here.came(said, attach, canWrite((attach.caller.claims as AltoClaims).roles)),
    detached: (attach: StatewireHost.Attach) => here.left(attach),
  };
});

/** The file's Statewire host as one fetch handler, built once per LiveWorker on its first request; `env` is the LiveWorker's. */
export const mapsHost = (env: unknown, sql: Sql): ((request: Request) => Promise<Response>) => statewireFile(() => MapsHost(), env, sql);
