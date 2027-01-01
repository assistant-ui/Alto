// A tool whose input is held to its whole schema. The MCP server holds only the names and the top's types to it: a text that
// is too long, a link that is no web address or a wrong field further in would come through. In words an agent can act on.
import { StatewireReject } from "statewire/host";
import { tool } from "statewire/mcp";

export const UTC_DATE = "^\\d{4}-\\d\\d-\\d\\d$";
export const UTC_TIME =
  "^\\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\\d|3[01])T([01]\\d|2[0-3]):[0-5]\\d:[0-5]\\d(\\.\\d+)?Z$";

export type Schema = {
  type?: string | readonly string[];
  enum?: readonly unknown[];
  maxLength?: number;
  pattern?: string;
  minimum?: number;
  maximum?: number;
  items?: Schema;
  maxItems?: number;
  properties?: Readonly<Record<string, Schema>>;
  required?: readonly string[];
};

const typeOf = (v: unknown) => (v === null ? "null" : Array.isArray(v) ? "array" : Number.isInteger(v) ? "integer" : typeof v);

/** What is wrong with it first. */
export function wrong(schema: Schema, v: unknown, at: string): string | undefined {
  const is = typeOf(v);
  const types = [schema.type ?? is].flat();
  if (!types.includes(is) && !(is === "integer" && types.includes("number"))) return `${at} has to be ${types.join(" or ")}`;
  if (schema.enum && !schema.enum.includes(v)) return `${at} has to be one of ${schema.enum.join(", ")}`;
  if (typeof v === "string") {
    if (v.length > (schema.maxLength ?? Infinity)) return `${at} is at most ${schema.maxLength} characters`;
    if (schema.pattern && !new RegExp(schema.pattern).test(v)) return `${at} has to look like ${schema.pattern}`;
    if (schema.pattern === UTC_DATE || schema.pattern === UTC_TIME) {
      // Date rolls February 30 into March. Compare just the UTC day so fractional seconds keep their precision.
      const day = v.slice(0, 10);
      const date = new Date(day);
      if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== day)
        return `${at} needs a valid calendar date`;
    }
  }
  if (typeof v === "number" && !(v >= (schema.minimum ?? -Infinity) && v <= (schema.maximum ?? Infinity))) return `${at} is out of range`;
  if (Array.isArray(v)) {
    if (v.length > (schema.maxItems ?? Infinity)) return `${at} has at most ${schema.maxItems}`;
    return schema.items && v.map((one, i) => wrong(schema.items!, one, `${at}[${i}]`)).find(Boolean);
  }
  if (is !== "object" || !schema.properties) return undefined;
  const given = Object.entries(v as object).filter(([, one]) => one !== undefined);
  const missing = schema.required?.find((name) => !given.some(([has]) => has === name));
  if (missing) return `${at} needs ${missing}`;
  return given.map(([name, one]) => (Object.hasOwn(schema.properties!, name) ? wrong(schema.properties![name]!, one, `${at}.${name}`) : `${at} takes no ${name}`)).find(Boolean);
}

export const held: typeof tool = ((definition: { parameters: Schema; execute(args: unknown, context: unknown): unknown }) =>
  tool({
    ...definition,
    execute(args: unknown, context: unknown) {
      const why = wrong(definition.parameters, args ?? {}, "input");
      if (why) throw new StatewireReject(`Nothing was done: ${why}.`, { code: "invalid" });
      return definition.execute(args ?? {}, context);
    },
  } as never)) as never;
