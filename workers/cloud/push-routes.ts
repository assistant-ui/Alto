import type { CloudExports } from "./platform/rpc";
import { didBatch, forAccount } from "./identity/did/did-alias";
import { parseDid } from "../../packages/app-bundle/src/swbn/identity";
import { decidedAt, decidedBy } from "./decided";
import { fail, json } from "./answers";
import { deviceSummary, parseDevice, parsePushPolicy, pushDeviceId, pushEndpoint, vapidErrorCode, vapidKey, type PushDevice, type PushDeviceSummary, type PushPolicy, type PushSummary } from "./push";
import { type Env, LIMITS } from "./platform/config";
import { jsonBody } from "./runtime/requests";
import { log } from "./platform/log";

/**
 * Web push (workers/cloud/push.ts), for the shell (workers/dashboard/src/runtime/capabilities/push.ts): GET /push, the key it subscribes
 * with and each app's notifications grant; PUT /push/apps { [did]: { allowed, name } | null }, from its grant outbox,
 * taken only over an earlier decision (decidedAt) and answering the one that stands; PUT /push/devices, a device's
 * subscription as PushSubscription.toJSON() gives it, with its browser's userAgent for its label; DELETE /push/devices
 * { endpoint }, a device turned off or signed out of. GET /push/devices lists the person's devices by id (pushDeviceId),
 * with when each was turned on and its label, never an endpoint or a key; DELETE /push/devices/<id> removes one from
 * another device, a lost or stolen one, so it gets no more pushes.
 */
export async function pushRoute(request: Request, path: string, user: string, env: Env, exports: CloudExports): Promise<Response> {
  const inbox = exports.Inbox.getByName(user);
  if (path === "/push" && request.method === "GET") {
    // A bad key is the cloud's to fix: the grants still read, and the shell offers no device.
    const key = await vapidKey(env)?.catch((e: unknown) => {
      log("push-error", { code: vapidErrorCode(e) });
      return undefined;
    });
    // Each app's grant is kept under the DID its data is (did-alias.ts), which its notices name it by.
    return json({ key: key?.publicKey ?? null, apps: await didBatch(exports).forDevices(await inbox.pushApps()) } satisfies PushSummary);
  }
  if (path === "/push/apps" && request.method === "PUT") {
    const body = (await jsonBody(request)) as Record<string, unknown> | null;
    if (!body || typeof body !== "object" || Array.isArray(body)) return fail("bad-request", "Send { [did]: { allowed, name } | null }.", 400);
    const patch: Record<string, PushPolicy | null> = {};
    for (const [did, v] of Object.entries(body)) {
      const policy = parsePushPolicy(v);
      if (!parseDid(did) || policy === undefined) return fail("bad-request", "Send { allowed, name } or null for each app's DID.", 400);
      patch[did] = policy;
    }
    if (Object.keys(patch).length > LIMITS.appsPerUser) return fail("bad-request", "Too many apps at once.", 400);
    const { kept, answer } = await forAccount(exports, patch);
    return json({ ok: true, decided: answer(await inbox.setPushApps(kept, decidedAt(request), decidedBy(request))) });
  }
  if (path === "/push/devices" && request.method === "PUT") {
    const device = parseDevice(await jsonBody(request), Date.now());
    if (!device) return fail("bad-request", "Send this device's push subscription ({ endpoint, keys: { p256dh, auth } }) from a browser's push service.", 400);
    await inbox.addDevice(device);
    return json({ ok: true });
  }
  if (path === "/push/devices" && request.method === "DELETE") {
    const endpoint = pushEndpoint(((await jsonBody(request)) as { endpoint?: unknown } | null)?.endpoint);
    if (!endpoint) return fail("bad-request", "Send { endpoint }: the device's push subscription.", 400);
    await inbox.removeDevices([endpoint]);
    return json({ ok: true });
  }
  if (path === "/push/devices" && request.method === "GET") {
    const devices: PushDevice[] = await inbox.devices();
    return json({ devices: await Promise.all(devices.map(deviceSummary)) } satisfies { devices: PushDeviceSummary[] });
  }
  const one = /^\/push\/devices\/([\w-]{16})$/.exec(path);
  if (one && request.method === "DELETE") {
    // Only this person's Inbox is looked in: an id of anyone else's device removes nothing.
    const devices: PushDevice[] = await inbox.devices();
    const ids = await Promise.all(devices.map((d) => pushDeviceId(d.endpoint)));
    const endpoints = devices.filter((_, i) => ids[i] === one[1]).map((d) => d.endpoint);
    if (endpoints.length) await inbox.removeDevices(endpoints);
    return json({ ok: true });
  }
  return fail("not-found", "Not found", 404);
}
