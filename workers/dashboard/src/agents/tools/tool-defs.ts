// Names, descriptions and input schemas of the Alto agent tools. Plain data,
// shared by the page (WebMCP) and the dev relay's MCP endpoint.

export interface ToolDef {
  name: string;
  title: string;
  description: string;
  inputSchema: {
    type: "object";
    properties: Record<string, unknown>;
    required?: string[];
    additionalProperties?: boolean;
  };
  annotations?: { readOnlyHint?: boolean; destructiveHint?: boolean };
}

const appId = {
  type: "string",
  description: "Id of an app, from list_apps. Dev app ids start with dev-.",
};
const path = {
  type: "string",
  description: 'File path inside the app, e.g. "/index.html" or "src/main.js".',
};

export const TOOL_DEFS: ToolDef[] = [
  {
    name: "list_apps",
    title: "List apps",
    description:
      "Lists installed apps (on the home screen) and dev apps (source files you can edit).",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    annotations: { readOnlyHint: true },
  },
  {
    name: "create_dev_app",
    title: "Create dev app",
    description:
      "Creates a dev app: an app whose source files live in Alto and reload live as you " +
      "write them. Plain HTML, CSS and ES modules run with no build step; bare imports " +
      "(e.g. react) need an import map, e.g. to https://esm.sh. The html template starts " +
      "with index.html, main.js and style.css, a welcome page to write over, and Alto's look to build with, kit.css and icons.svg; react adds React's own files (/react/) and an " +
      "import map to them; empty has no files.",
    inputSchema: {
      type: "object",
      properties: {
        name: { type: "string", description: "Display name." },
        template: { type: "string", enum: ["html", "react", "empty"], default: "html" },
      },
      required: ["name"],
      additionalProperties: false,
    },
  },
  {
    name: "write_file",
    title: "Write file",
    description:
      "Creates or replaces a text file in a dev app. A running copy of the app reloads.",
    inputSchema: {
      type: "object",
      properties: { appId, path, content: { type: "string", description: "Full file text." } },
      required: ["appId", "path", "content"],
      additionalProperties: false,
    },
  },
  {
    name: "read_file",
    title: "Read file",
    description: "Reads a text file from a dev app.",
    inputSchema: {
      type: "object",
      properties: { appId, path },
      required: ["appId", "path"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true },
  },
  {
    name: "list_files",
    title: "List files",
    description: "Lists a dev app's files with their sizes.",
    inputSchema: {
      type: "object",
      properties: { appId },
      required: ["appId"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true },
  },
  {
    name: "delete_file",
    title: "Delete file",
    description: "Deletes a file from a dev app.",
    inputSchema: {
      type: "object",
      properties: { appId, path },
      required: ["appId", "path"],
      additionalProperties: false,
    },
    annotations: { destructiveHint: true },
  },
  {
    name: "open_app",
    title: "Open app",
    description:
      "Shows an app in Alto. Dev apps open in the Dev viewer with their files and logs; " +
      "installed apps open full screen. Logs are collected only while an app is open.",
    inputSchema: {
      type: "object",
      properties: { appId },
      required: ["appId"],
      additionalProperties: false,
    },
  },
  {
    name: "get_app_logs",
    title: "Get app logs",
    description:
      "Console output, uncaught errors and failed loads from an app running in this tab, " +
      "oldest first. Pass `since` (the last seq you saw) to get only new entries.",
    inputSchema: {
      type: "object",
      properties: {
        appId,
        since: { type: "number", description: "Return entries after this seq." },
        limit: { type: "number", description: "Most entries to return (default 200)." },
      },
      required: ["appId"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true },
  },
  {
    name: "promote_dev_app",
    title: "Promote dev app",
    description:
      "Packs a dev app into a signed bundle and installs it on the home screen. " +
      "Promoting again updates the same installed app.",
    inputSchema: {
      type: "object",
      properties: { appId },
      required: ["appId"],
      additionalProperties: false,
    },
  },
  {
    name: "install_app_from_url",
    title: "Install app from URL",
    description:
      "Downloads an app bundle (.wbn) and installs it, once the person says yes in Alto. The URL must be https (or http on localhost) and allow cross-origin requests; any other address is refused without asking.",
    inputSchema: {
      type: "object",
      properties: { url: { type: "string", description: "URL of a .wbn file." } },
      required: ["url"],
      additionalProperties: false,
    },
  },
];
