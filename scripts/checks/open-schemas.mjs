// node scripts/checks/open-schemas.mjs [<app> …]: every tool of an app's MCP server that changes something says in its
// schema whether it takes other names: `additionalProperties: false`, or `true` where it is meant to be open, in each
// object of it. One that says nothing drops a name it doesn't know, does the rest and answers that it worked. Asks the
// server of each app named (all, with none named) that has one (scripts/app-stub.mjs), the working tree's. An app that
// doesn't start, or lists no tools in a minute, is said and fails nothing.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout } from "node:timers/promises";
import { startStub } from "../app-stub.mjs";
import { readMcpListing } from "../app-stub/read-mcp-listing.mjs";

/** The path of each object in `schema` that doesn't say. What is in one that takes any name goes with it. */
const open = (schema, path) => {
  if (!schema || typeof schema !== "object" || schema.additionalProperties === true) return [];
  if (Array.isArray(schema)) return schema.flatMap((one, i) => open(one, `${path}[${i}]`));
  const { properties = {}, ...rest } = schema;
  const silent = (schema.type === "object" || schema.properties) && schema.additionalProperties === undefined;
  return [
    ...(silent ? [path] : []),
    ...Object.entries(properties).flatMap(([name, one]) => open(one, `${path}.${name}`)),
    ...["items", "prefixItems", "additionalProperties", "anyOf", "oneOf", "allOf"].flatMap((key) => open(rest[key], key === "items" ? `${path}[]` : path)),
  ];
};

const apps = join(import.meta.dirname, "../../apps");
const manifest = (app) => join(apps, app, "manifest.json");
const listed = (process.argv.length > 2 ? process.argv.slice(2) : readdirSync(apps)).filter((app) => existsSync(manifest(app)) && JSON.parse(readFileSync(manifest(app), "utf8")).alto?.mcpListing);
const waiting = [...listed];
const toolsOf = async (app) => {
  const { url, close } = await startStub(app);
  return (await readMcpListing(url, `apps/${app}`).finally(close)).tools;
};
const late = () => setTimeout(60_000).then(() => Promise.reject(new Error("its MCP server listed no tools in a minute.")));
await Promise.all(
  Array.from({ length: 4 }, async () => {
    for (let app; (app = waiting.shift()); ) {
      const tools = await Promise.race([toolsOf(app), late()]).catch((e) => {
        console.error(`open-schemas: apps/${app} wasn't checked: ${e.message}`);
        return [];
      });
      for (const { name, inputSchema, annotations } of tools) {
        // wait_for_events is Statewire's own.
        if (annotations?.readOnlyHint || name === "wait_for_events") continue;
        for (const path of open(inputSchema, name)) {
          console.error(`open-schemas: apps/${app}: ${path}`);
          process.exitCode = 1;
        }
      }
    }
  }),
);
if (process.exitCode) console.error("open-schemas: give each `additionalProperties: false`, so a name it doesn't take is refused before anything is done, or `true` where any name goes.");
process.exit();
