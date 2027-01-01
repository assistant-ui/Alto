// @alto-os/sdk/statewire/mcp: Statewire's MCP events with Alto's words. An entry of its own, as statewire/mcp is: it needs
// @modelcontextprotocol/server, which an app without agent tools doesn't install.
import { useMcpEvent as useStatewireMcpEvent, type StatewireMcp } from "statewire/mcp";

type Schema = StatewireMcp.Event["parameters"];
/** What a schema's values are, as statewire reads it. */
type ValueOf<S extends Schema> = ReturnType<typeof useStatewireMcpEvent<S>> extends StatewireMcp.Event<infer V, any> ? V : never;

/**
 * Statewire's useMcpEvent, for a file's events, with one option more. An agent session hears of a file only what its
 * agent subscribes to. `onOpen` (experimental: it may change or go at any time): the session is subscribed to this event
 * as the file is opened in it, because it is what an agent opens the file for, such as a person asking it for something.
 * Alto reads it at that moment only, for a file's first five; the person and the agent can end it, and it stays ended.
 */
export const unstable_useMcpEvent = <const Args extends Schema = { type: "object"; properties: {} }, const Payload extends Schema & { readonly type: "object" } = { type: "object" }>({
  onOpen,
  ...definition
}: {
  readonly description: string;
  readonly parameters?: Args;
  readonly payload?: Payload;
  readonly onOpen?: boolean;
  readonly _meta?: Readonly<Record<string, unknown>>;
  readonly filter?: (args: ValueOf<Args>, payload: ValueOf<Payload>, subscriber: StatewireMcp.Subscriber) => boolean;
  readonly subscribed?: (args: ValueOf<Args>, subscriber: StatewireMcp.Subscriber) => void;
  readonly unsubscribed?: (args: ValueOf<Args>, subscriber: StatewireMcp.Subscriber) => void;
}): StatewireMcp.Event<ValueOf<Args>, ValueOf<Payload>> =>
  useStatewireMcpEvent({ ...definition, ...(onOpen && { _meta: { ...definition._meta, "alto/onOpen": true } }) } as Parameters<typeof useStatewireMcpEvent>[0]) as StatewireMcp.Event<ValueOf<Args>, ValueOf<Payload>>;
