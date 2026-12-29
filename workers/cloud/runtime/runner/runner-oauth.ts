import type { DurableObjectState } from "cloudflare:workers";
import type { Meta } from "./app-runner";
import { fail, json } from "../../answers";
import type { Deployed } from "../../apps/deployment/deploy";
import type { AppStore } from "../../apps/store/app-store";
import type { StorageDid } from "../../identity/did/did-alias";
import { OAUTH_FLOW_MS, clientInput, errorCode, fileRef, flowHost, isSignInPage, keepFlow, keptClient, networkRefusal, newNonce, oauthDefinition, redirectUriFor, startFlow, takeFlow, type Flow, type OAuthDefinition } from "../../identity/oauth/sign-in";
import { log } from "../../platform/log";
import { jsonBody, type Call } from "../requests";

type FacetOAuth = (op: string, def: OAuthDefinition | null, input: object) => Promise<unknown>;

interface OAuthFile {
  kv(): DurableObjectState["storage"]["kv"];
  meta(): Meta | undefined;
  running(): Pick<Deployed, "network"> | undefined;
  shellOrigins(): string[];
  store(app: StorageDid): Pick<AppStore, "setOauthConfig">;
  withOAuth(run: (oauth: FacetOAuth) => Promise<unknown>): Promise<unknown>;
  id(meta: Meta): string;
  storageDid(app: string): Promise<StorageDid>;
}

export class RunnerOAuth {
  readonly #file: OAuthFile;

  constructor(file: OAuthFile) {
    this.#file = file;
  }

  /**
   * Host-owned sign-in: POST { op, client, input? } from the app's own origin with its DBAT token,
   * never through the shell. The state is for anyone who may call the file; the rest is the owner's, in person (not a
   * CLI or an agent). A client the owner gives is kept by AppStore, sealed, and never handed back, its id included.
   */
  async call(request: Request, meta: Meta, call: Call, isOwner: boolean): Promise<Response> {
    if (request.method !== "POST") return fail("method", "POST.", 405);
    if (!call.direct) return fail("direct-only", "A sign-in is the app's own call from its origin, with its own token, never through the shell.", 403);
    const body = (await jsonBody(request)) as { op?: unknown; client?: unknown; input?: unknown } | null | undefined;
    if (body === undefined) return fail("too-big", "Request bodies are capped at 1 MB.", 413);
    const def = oauthDefinition(body?.client);
    if (typeof def === "string") return fail("bad-client", def, 400);
    const refused = networkRefusal(def, this.#file.running()?.network);
    if (refused) return fail("bad-client", refused, 400);
    const op = body?.op;
    if (op !== "state" && !(isOwner && !call.via && !call.agent)) return fail("owner-only", "Only the file's owner, in the app, signs it in.", 403);
    const host = this.#file.shellOrigins()[0] ?? "";
    const redirectUri = redirectUriFor(host, meta.app);
    const store = this.#file.store(meta.app);
    const state = async () => {
      const r = (await this.#file.withOAuth((oauth) => oauth("state", def, {}))) as { status: string; own?: boolean; error?: string };
      return json(r.status === "needs-client" ? { status: r.status, redirectUri } : r);
    };
    switch (op) {
      case "state":
        return state();
      case "set-client": {
        const client = clientInput(def, body?.input);
        if (typeof client === "string") return fail("bad-request", client, 400);
        // Bound to this token URL and authorize origin: the runtime gives it to no other.
        await store.setOauthConfig(meta.owner, def.clientId, keptClient(def, client));
        log("oauth-client", { app: meta.app, set: true });
        return state();
      }
      case "forget-client":
        await store.setOauthConfig(meta.owner, def.clientId, null);
        await this.#file.withOAuth((oauth) => oauth("sign-out", def, {}));
        log("oauth-client", { app: meta.app, set: false });
        return state();
      case "sign-out":
        await this.#file.withOAuth((oauth) => oauth("sign-out", def, {}));
        return state();
      case "start": {
        const flowNonce = newNonce();
        const stateValue = fileRef(this.#file.id(meta), newNonce());
        const r = (await this.#file.withOAuth((oauth) => oauth("start", def, { state: stateValue, redirectUri }))) as { url?: string; error?: string };
        if (!r.url) return fail("needs-client", "Give this app an OAuth client on this host first.", 409, { redirectUri });
        if (!isSignInPage(r.url, def)) return fail("bad-client", "The sign-in doesn't go to the client's authorize URL.", 400);
        this.#pruneFlows();
        keepFlow(this.#file.kv(), flowNonce, { owner: meta.owner, state: stateValue, url: r.url, at: Date.now() }, stateValue.slice(stateValue.lastIndexOf(".") + 1));
        return json({ startUrl: `${host}/dbcr/${meta.app}/start?${new URLSearchParams({ flow: fileRef(this.#file.id(meta), flowNonce) })}` });
      }
    }
    return fail("bad-op", "op is state, set-client, forget-client, sign-out or start.", 400);
  }

  /** Drops flows past their time. */
  #pruneFlows() {
    for (const [key, r] of this.#file.kv().list<{ at: number }>({ prefix: "oauth-" })) {
      if (Date.now() - r.at > OAUTH_FLOW_MS) this.#file.kv().delete(key);
    }
  }

  /** ShellEntry's GET /sign-in-page: the provider's host one of this file's flows goes to, for its owner alone. */
  async oauthPage(input: { user: string; app: string; flow: string }): Promise<string | undefined> {
    const app = await this.#file.storageDid(input.app);
    const meta = this.#file.meta();
    return meta && meta.deleted === undefined && meta.app === app ? flowHost(this.#file.kv(), input.flow, input.user) : undefined;
  }

  /** ShellEntry's GET /dbcr/<app DID>/start for one of this file's flows: where to send the person, or why not. */
  async oauthStart(input: { user: string | undefined; app: string; flow: string; back?: Flow["back"] }): Promise<{ url: string } | { refused: string }> {
    input = { ...input, app: await this.#file.storageDid(input.app) };
    const meta = this.#file.meta();
    if (!meta || meta.deleted !== undefined || meta.app !== input.app) return { refused: "not-found" };
    return startFlow(this.#file.kv(), input.flow, input.user, input.back);
  }

  /**
   * ShellEntry's GET /dbcr/<app DID>/callback for one of this file's sign-ins: when this browser started it (its flow
   * cookie) and the person signed in to the host is the file's owner, the code (or the provider's error) goes to the
   * file's runtime, which redeems it. Answers how it went ("done", or a reason) and the shell's way back.
   */
  async oauthCallback(input: { user: string | undefined; app: string; state: string; cookie?: string; code?: string; error?: string }): Promise<{ outcome: string; back?: Flow["back"] }> {
    input = { ...input, app: await this.#file.storageDid(input.app) };
    const meta = this.#file.meta();
    if (!meta || meta.deleted !== undefined || meta.app !== input.app) return { outcome: "not-found" };
    const taken = takeFlow(this.#file.kv(), input.state.slice(input.state.lastIndexOf(".") + 1), input.cookie, input.user);
    if ("refused" in taken) return { outcome: taken.refused, ...(taken.back ? { back: taken.back } : {}) };
    if (taken.flow.state !== input.state) return { outcome: "expired", ...(taken.flow.back ? { back: taken.flow.back } : {}) };
    const code = typeof input.code === "string" && input.code.length > 0 && input.code.length <= 4096 ? input.code : undefined;
    const r = (await this.#file.withOAuth((oauth) =>
      oauth("finish", null, code && input.error === undefined ? { state: input.state, code } : { state: input.state, error: errorCode(input.error) }),
    )) as { ok?: true; error?: string };
    const outcome = r.ok ? "done" : r.error === "denied" ? "access_denied" : "failed";
    if (r.ok) this.#file.kv().put("signed-in", true);
    log("oauth-callback", { app: meta.app, outcome });
    return { outcome, ...(taken.flow.back ? { back: taken.flow.back } : {}) };
  }
}
