import { warmSandboxOrigin } from "./sandbox-frame";
import { KEEP_LABEL } from "../../../../sandbox/src/config";

/**
 * The origin an app runs on. Production uses `<key>.<sandbox-domain>`: set
 * VITE_ALTO_SANDBOX_ORIGIN="https://{key}.apps.auiusercontent.com".
 * On localhost each app gets `<key>.localhost:10032`. Any other host has no
 * wildcard name for apps, and the sandbox runs no app on a host without one
 * (APP_HOST_SUFFIXES in workers/sandbox/src/config.ts): the origin built there
 * names no app, and launch refuses it (NO_APP_HOST).
 * VITE_ALTO_SANDBOX_PORT moves the dev sandbox to another port.
 */
export function sandboxOrigin(key: string): string {
  const template = import.meta.env.VITE_ALTO_SANDBOX_ORIGIN as
    | string
    | undefined;
  if (template) return template.replace("{key}", key);
  const port = (import.meta.env.VITE_ALTO_SANDBOX_PORT as string | undefined) || "10032";
  const { protocol, hostname } = location;
  if (hostname === "localhost" || hostname === "127.0.0.1") {
    return `http://${key}.localhost:${port}`;
  }
  return `${protocol}//${hostname}:${port}`;
}

/** Why apps can't run from this page's host, or undefined when they can (see sandboxOrigin). */
export const NO_APP_HOST =
  !import.meta.env.VITE_ALTO_SANDBOX_ORIGIN && location.hostname !== "localhost" && location.hostname !== "127.0.0.1"
    ? `Apps can't run from ${location.hostname}: open Alto on localhost, or build it with VITE_ALTO_SANDBOX_ORIGIN.`
    : undefined;

/**
 * Warm the sandbox's shared connection on the keep origin, which names no app. Installed apps' origins
 * aren't looked up ahead of an open, since each lookup would tell the sandbox zone's DNS a salted label the person
 * isn't loading (AUI-856).
 */
export function warmSandbox(): void {
  if (!NO_APP_HOST) warmSandboxOrigin(sandboxOrigin(KEEP_LABEL));
}
