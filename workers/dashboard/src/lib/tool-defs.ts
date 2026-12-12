// Names, descriptions and input schemas of the appOS agent tools. Plain data,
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
      "Creates a dev app: an app whose source files live in appOS and reload live as you " +
      "write them. Plain HTML, CSS and ES modules run with no build step; bare imports " +
      "(e.g. react) need an import map, e.g. to https://esm.sh. The html template starts " +
      "with index.html, main.js and style.css; react adds React's own files (/react/) and an " +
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
      "Shows an app in appOS. Dev apps open in the Dev viewer with their files and logs; " +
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
      "Bundles a dev app into a Web Bundle (.wbn) and installs it on the home screen. " +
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
      "Downloads a Web Bundle (.wbn) and installs it. The URL must allow cross-origin requests.",
    inputSchema: {
      type: "object",
      properties: { url: { type: "string", description: "URL of a .wbn file." } },
      required: ["url"],
      additionalProperties: false,
    },
  },
];

const docId = {
  type: "string",
  description: "Id of a document, from list_documents or create_document.",
};

/**
 * Markdown documents agents can read and write. They are live files in the
 * appOS cloud, so the dev relay runs these
 * itself (scripts/documents.ts): they work with no appOS tab open, and an
 * open document shows each write at once. Not on WebMCP.
 */
export const DOCUMENT_TOOL_DEFS: ToolDef[] = [
  {
    name: "list_documents",
    title: "List documents",
    description: "Lists the Markdown documents agents can edit: id, title, rev and the link that opens each in appOS.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    annotations: { readOnlyHint: true },
  },
  {
    name: "read_document",
    title: "Read document",
    description: "Reads a document's Markdown and its rev. Pass the rev back to write_document as baseRev.",
    inputSchema: {
      type: "object",
      properties: { id: docId },
      required: ["id"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true },
  },
  {
    name: "write_document",
    title: "Write document",
    description:
      "Replaces a document's Markdown; anyone who has it open sees it at once. With baseRev, the write " +
      "only lands if nobody changed the document since that rev; otherwise it returns conflict with the " +
      "current markdown and rev, to merge and retry.",
    inputSchema: {
      type: "object",
      properties: {
        id: docId,
        markdown: { type: "string", description: "The full document." },
        baseRev: { type: "number", description: "The rev you read. Recommended." },
      },
      required: ["id", "markdown"],
      additionalProperties: false,
    },
  },
  {
    name: "create_document",
    title: "Create document",
    description:
      "Makes a Markdown document and returns its id and link (open the link in appOS to see it). " +
      "The first # heading is its title; a title is added as one when the Markdown has none.",
    inputSchema: {
      type: "object",
      properties: {
        title: { type: "string" },
        markdown: { type: "string", description: "Starting text. Default: empty." },
      },
      required: ["title"],
      additionalProperties: false,
    },
  },
  {
    name: "add_document",
    title: "Add document",
    description: "Adds an existing document by its link (/f/<id>#k=<key>, from Copy link in Markdown) so agents can edit it.",
    inputSchema: {
      type: "object",
      properties: { link: { type: "string" } },
      required: ["link"],
      additionalProperties: false,
    },
  },
];
