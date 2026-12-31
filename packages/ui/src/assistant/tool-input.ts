// Holds what a model sends a tool to the tool's schema, which nothing between the two does.

/** What of `sent` its schema refuses with `additionalProperties: false`, in toolport's words, which hold it over MCP. No app's tool here has oneOf, anyOf, allOf or $ref in its schema. */
function unknownIn(schema: any, sent: unknown, at = ""): string[] {
  if (Array.isArray(sent)) return sent.flatMap((one, i) => unknownIn(schema?.items, one, `${at}[${i}]`));
  if (typeof sent !== "object" || !sent || !schema) return [];
  const known = schema.properties ?? {};
  return Object.entries(sent).flatMap(([name, one]) => {
    const path = at ? `${at}.${name}` : name;
    if (Object.hasOwn(known, name)) return unknownIn(known[name], one, path);
    return schema.additionalProperties === false && one !== undefined ? [`unknown argument "${path}" (${at && `"${at}" `}takes ${Object.keys(known).join(", ") || "none"})`] : [];
  });
}

const typeOf = (v: unknown) => (Array.isArray(v) ? "array" : typeof v);
/** Why a call with `sent` isn't what its schema takes, for the model; undefined where it is. Besides unknown names, what is left out, of another type or not among the choices at its top. A null is left out, as some models send it. */
export function misfit(schema: any, sent: unknown): string | undefined {
  const given = (sent ?? {}) as Record<string, unknown>;
  const wrong = [
    ...unknownIn(schema, given),
    ...Object.entries<{ type?: string | string[]; enum?: unknown[] }>(schema.properties ?? {}).flatMap(([name, { type, enum: choices }]) => {
      const one = given[name] ?? undefined;
      if (one === undefined) return schema.required?.includes(name) ? [`missing required argument "${name}"`] : [];
      const is = [typeOf(one), ...(Number.isInteger(one) ? ["integer"] : [])];
      if (type && ![type].flat().some((t) => is.includes(t))) return [`"${name}" expected ${type}, got ${typeOf(one)}`];
      return choices && !choices.includes(one) ? [`"${name}" must be one of ${choices.join(", ")}`] : [];
    }),
  ];
  return wrong.length ? [...wrong, "nothing was done"].join("; ") : undefined;
}
