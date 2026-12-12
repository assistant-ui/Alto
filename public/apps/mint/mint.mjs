#!/usr/bin/env node
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join, relative, resolve } from "node:path";
import { chmod, mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { homedir, hostname } from "node:os";
// node_modules/.pnpm/aui-auth@0.3.0_next@16.4.6_@babel+core@7.29.13_supports-color@10.2.2__@playwright+test@_64bef24b62dd7cb2a29dd90d1656d82f/node_modules/aui-auth/dist/encoding-DEmKyjrJ.js
function e$1(e) {
	let t = ``;
	for (let n of e) t += String.fromCharCode(n);
	return btoa(t).replace(/\+/g, `-`).replace(/\//g, `_`).replace(/=+$/g, ``);
}
function t$2(t) {
	return e$1(crypto.getRandomValues(new Uint8Array(t)));
}
// node_modules/.pnpm/aui-auth@0.3.0_next@16.4.6_@babel+core@7.29.13_supports-color@10.2.2__@playwright+test@_64bef24b62dd7cb2a29dd90d1656d82f/node_modules/aui-auth/dist/env-Cc6tO1Ea.js
function t$1(e) {
	let t;
	try {
		t = new URL(e);
	} catch {
		return !1;
	}
	return t.origin === e ? t.protocol === `https:` ? t.port === `` : t.protocol === `http:` && t.hostname === `localhost` && t.port !== `` : !1;
}
function n$1(e) {
	return t$1(e) ? e : `urn:aui:${e}`;
}
function i() {
	return globalThis.process?.env ?? {};
}
// node_modules/.pnpm/aui-auth@0.3.0_next@16.4.6_@babel+core@7.29.13_supports-color@10.2.2__@playwright+test@_64bef24b62dd7cb2a29dd90d1656d82f/node_modules/aui-auth/dist/resource-wi7kQr_b.js
var e = /* @__PURE__ */ new Set([`/api/auth/oauth2/token`, `/api/auth/device/code`]);
function t(e) {
	return e instanceof URLSearchParams ? e : typeof e == `string` ? new URLSearchParams(e) : null;
}
function n(n, r) {
	return r ? (async (i, a) => {
		let o = new URL(i instanceof Request ? i.url : i);
		if (e.has(o.pathname)) {
			let e = t(a?.body);
			if (e && e.get(`resource`) !== r) return Response.json({
				error: `invalid_target`,
				error_description: `aui-auth asks only for ${r}, which accounts refused`
			}, { status: 503 });
		}
		return n(i, a);
	}) : n;
}
// node_modules/.pnpm/authical@0.0.4/node_modules/authical/dist/provider-Cg7p7ccJ.js
/**
* A request to the provider that failed: `status` is the HTTP status it
* answered with, or 0 when the request's deadline passed before it was sent.
*/
var ProviderError = class extends Error {
	status;
	constructor(message, status) {
		super(message);
		this.name = "ProviderError";
		this.status = status;
	}
};
var OAuthTokenError = class extends ProviderError {
	code;
	description;
	constructor(status, code, description) {
		super(`Token request failed: ${status} ${code} ${description}`, status);
		this.name = "OAuthTokenError";
		this.code = code;
		this.description = description;
	}
};
var TRANSIENT_STATUSES = /* @__PURE__ */ new Set([
	408,
	425,
	429
]);
/**
* Whether the provider rejected the token, the client, or the user, which
* ends the login built on them, as opposed to failing to answer, which keeps
* it. Any 4xx but a timeout or a rate limit counts: a provider answers a
* revoked token or a disabled client with 400 as readily as with 401.
*/
function isAccessDenied(error) {
	return error instanceof ProviderError && error.status >= 400 && error.status < 500 && !TRANSIENT_STATUSES.has(error.status);
}
var DEFAULT_REQUEST_TIMEOUT_MS = 1e4;
function providerEndpoint(issuer, path) {
	return new URL(path, issuer).toString();
}
/**
* The provider's API base, `<issuer>/api/auth`: the issuer identifier it
* stamps on tokens and authorization responses as `iss`, and the resource it
* accepts by default.
*/
function apiBase(issuer) {
	return providerEndpoint(issuer, "/api/auth");
}
async function providerFetch(options, path, init = {}, deadline) {
	const doFetch = options.fetch ?? globalThis.fetch.bind(globalThis);
	const timeoutMs = options.timeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS;
	const remaining = deadline === void 0 ? timeoutMs : Math.min(timeoutMs, deadline - Date.now());
	if (remaining <= 0) throw new ProviderError("Provider request deadline passed", 0);
	return doFetch(providerEndpoint(options.issuer, path), {
		...init,
		cache: "no-store",
		signal: AbortSignal.timeout(remaining)
	});
}
// node_modules/.pnpm/authical@0.0.4/node_modules/authical/dist/token-BuVsE-xv.js
async function tokenErrorFrom(response) {
	const text = await response.text().catch(() => "");
	let code = "unknown_error";
	let description = text;
	try {
		const parsed = JSON.parse(text);
		code = parsed.error ?? code;
		description = parsed.error_description ?? description;
	} catch {}
	return new OAuthTokenError(response.status, code, description);
}
/** Whether the provider refused the `resource` itself rather than the grant. */
function refusesResource(error) {
	return error.code === "invalid_target" || error.code === "invalid_request" && /resource/i.test(error.description);
}
/**
* Posts a grant to the token endpoint, with `client_secret` when the client
* has one (client_secret_post) and `resource` when it names an audience.
* Rejects with `OAuthTokenError` for an OAuth error response.
*/
function requestToken(options, params, deadline) {
	return postToken(options, params, deadline, true);
}
async function postToken(options, params, deadline, withAudience) {
	const body = new URLSearchParams({
		client_id: options.clientId,
		...params
	});
	if (options.clientSecret) body.set("client_secret", options.clientSecret);
	if (options.audience && withAudience) body.set("resource", options.audience);
	const response = await providerFetch(options, "/api/auth/oauth2/token", {
		method: "POST",
		headers: { "Content-Type": "application/x-www-form-urlencoded" },
		body
	}, deadline);
	if (!response.ok) {
		const error = await tokenErrorFrom(response);
		if (withAudience && options.audience && refusesResource(error)) return postToken(options, params, deadline, false);
		throw error;
	}
	return await response.json();
}
/**
* How long a refused refresh waits before its one retry. Better Auth marks a
* refresh token rotated before it stores the answer it replays inside its
* reuse window, so a refresh racing one in flight is refused until then.
*/
var REFRESH_REFUSAL_RETRY_MS = 1e3;
/**
* Spends a refresh token, trying once more after a refusal (see
* `REFRESH_REFUSAL_RETRY_MS`). A second refusal rejects, and is the end of
* the login; an outage rejects at once, with no retry.
*/
async function refreshTokens(options, refreshToken, sleep = (ms) => new Promise((done) => setTimeout(done, ms))) {
	const grant = () => requestToken(options, {
		grant_type: "refresh_token",
		refresh_token: refreshToken
	});
	try {
		return await grant();
	} catch (error) {
		if (!isAccessDenied(error)) throw error;
	}
	await sleep(REFRESH_REFUSAL_RETRY_MS);
	return grant();
}
async function fetchUserInfo(options, accessToken) {
	const response = await providerFetch(options, "/api/auth/oauth2/userinfo", { headers: { Authorization: `Bearer ${accessToken}` } });
	if (!response.ok) throw new ProviderError(`Failed to load user info: ${response.status}`, response.status);
	const data = await response.json();
	return {
		id: data.sub,
		email: data.email ?? "",
		name: data.name ?? data.email ?? data.sub,
		image: data.picture ?? null
	};
}
function tokensFromResponse(response, previous, now) {
	return {
		accessToken: response.access_token,
		refreshToken: response.refresh_token ?? previous?.refreshToken ?? null,
		idToken: response.id_token ?? previous?.idToken ?? null,
		accessTokenExpiresAt: typeof response.expires_at === "number" ? response.expires_at * 1e3 : now + (response.expires_in ?? 3600) * 1e3
	};
}
// node_modules/.pnpm/authical@0.0.4/node_modules/authical/dist/device.js
var DEVICE_CODE_GRANT_TYPE = "urn:ietf:params:oauth:grant-type:device_code";
var SLOW_DOWN_STEP_MS = 5e3;
var DEFAULT_REFRESH_BEFORE_EXPIRY_MS = 3e5;
function timerSleep(ms, signal) {
	return new Promise((resolve, reject) => {
		if (signal?.aborted) {
			reject(signal.reason ?? /* @__PURE__ */ new Error("Device login aborted"));
			return;
		}
		const timer = setTimeout(() => {
			signal?.removeEventListener("abort", abort);
			resolve();
		}, ms);
		function abort() {
			clearTimeout(timer);
			reject(signal?.reason ?? /* @__PURE__ */ new Error("Device login aborted"));
		}
		signal?.addEventListener("abort", abort, { once: true });
	});
}
/**
* The RFC 8628 device authorization grant, for a desktop app, a CLI, or any
* process without a browser of its own: `start` asks for a code, the person
* approves it on the provider's device page, `wait` polls the token endpoint
* until the approval lands, and `refresh` and `ensureFresh` keep the token set
* alive afterwards. The credentials the flow hands back belong to the device,
* not to the browser session that approved them, so they outlive it. Where
* they are stored is the app's decision.
*/
function createDeviceLogin(config) {
	const now = config.now ?? Date.now;
	const sleep = config.sleep ?? timerSleep;
	const scope = config.scope ?? "openid profile email offline_access";
	const audience = config.audience === void 0 ? apiBase(config.issuer) : config.audience || null;
	const deviceName = config.deviceName?.trim();
	const refreshBeforeExpiryMs = config.refreshBeforeExpiryMs ?? DEFAULT_REFRESH_BEFORE_EXPIRY_MS;
	const fetchOptions = {
		issuer: config.issuer,
		fetch: config.fetch,
		timeoutMs: config.requestTimeoutMs
	};
	const tokenOptions = (resource) => ({
		...fetchOptions,
		clientId: config.clientId,
		audience: resource
	});
	const refreshing = /* @__PURE__ */ new Map();
	async function requestCode(resource) {
		const body = new URLSearchParams({
			client_id: config.clientId,
			scope
		});
		if (resource) body.set("resource", resource);
		if (deviceName) body.set("device_name", deviceName);
		const response = await providerFetch(fetchOptions, "/api/auth/device/code", {
			method: "POST",
			headers: { "Content-Type": "application/x-www-form-urlencoded" },
			body
		});
		if (!response.ok) {
			const error = await tokenErrorFrom(response);
			if (resource && refusesResource(error)) return requestCode(null);
			throw error;
		}
		const data = await response.json();
		return {
			deviceCode: data.device_code,
			userCode: data.user_code,
			verificationUri: data.verification_uri,
			verificationUriComplete: data.verification_uri_complete,
			expiresAt: now() + data.expires_in * 1e3,
			intervalMs: (data.interval ?? 5) * 1e3,
			resource
		};
	}
	async function credentialsFrom(response, previous) {
		const tokens = tokensFromResponse(response, previous?.tokens ?? null, now());
		return {
			user: previous?.user ?? await fetchUserInfo(fetchOptions, tokens.accessToken),
			tokens
		};
	}
	return {
		/** Asks the provider for a device code and the user code to show. */
		start() {
			return requestCode(audience);
		},
		/**
		* Polls until the person approves, at the interval the provider asked for
		* (`slow_down` adds five seconds), and resolves with the token set and the
		* profile from userinfo. Rejects with `OAuthTokenError` `access_denied`
		* when the person refuses and `expired_token` when nobody answers in time.
		*/
		async wait(authorization, options = {}) {
			let intervalMs = authorization.intervalMs;
			for (;;) {
				if (now() >= authorization.expiresAt) throw new OAuthTokenError(400, "expired_token", "The device code expired before it was approved");
				await sleep(intervalMs, options.signal);
				try {
					return await credentialsFrom(await requestToken(tokenOptions(authorization.resource), {
						grant_type: DEVICE_CODE_GRANT_TYPE,
						device_code: authorization.deviceCode
					}), null);
				} catch (error) {
					if (error instanceof OAuthTokenError) {
						if (error.code === "authorization_pending") continue;
						if (error.code === "slow_down") {
							intervalMs += SLOW_DOWN_STEP_MS;
							continue;
						}
					}
					throw error;
				}
			}
		},
		/**
		* Spends the refresh token for a new token set. A provider that rotates
		* refresh tokens, as Better Auth does, hands back a new one on every use,
		* so the credentials this resolves with replace the ones passed in. Calls
		* for one refresh token share one request, and a refusal is tried once
		* more (`refreshTokens`), because another process may be rotating the same
		* token. A rejection that `isAccessDenied` accepts means the login is
		* over; anything else says nothing about it.
		*/
		async refresh(credentials) {
			const { refreshToken } = credentials.tokens;
			if (!refreshToken) throw new OAuthTokenError(400, "invalid_grant", "The credentials carry no refresh token");
			let pending = refreshing.get(refreshToken);
			if (!pending) {
				pending = refreshTokens(tokenOptions(audience), refreshToken, (ms) => sleep(ms)).then((response) => credentialsFrom(response, credentials)).finally(() => refreshing.delete(refreshToken));
				refreshing.set(refreshToken, pending);
			}
			return pending;
		},
		/** The credentials as they are while the access token has time left, refreshed otherwise. */
		async ensureFresh(credentials) {
			if (credentials.tokens.accessTokenExpiresAt - refreshBeforeExpiryMs > now()) return credentials;
			return this.refresh(credentials);
		},
		/**
		* Revokes the refresh token at the provider (RFC 7009), which ends the
		* login there; forgetting the credentials stays the caller's part. A
		* login without a refresh token has nothing to revoke.
		*/
		async revoke(credentials) {
			const { refreshToken } = credentials.tokens;
			if (!refreshToken) return;
			const response = await providerFetch(fetchOptions, "/api/auth/oauth2/revoke", {
				method: "POST",
				headers: { "Content-Type": "application/x-www-form-urlencoded" },
				body: new URLSearchParams({
					client_id: config.clientId,
					token: refreshToken,
					token_type_hint: "refresh_token"
				})
			});
			if (!response.ok) throw await tokenErrorFrom(response);
		}
	};
}
// node_modules/.pnpm/aui-auth@0.3.0_next@16.4.6_@babel+core@7.29.13_supports-color@10.2.2__@playwright+test@_64bef24b62dd7cb2a29dd90d1656d82f/node_modules/aui-auth/dist/device.js
function s(n$2) {
	let r = n$2.audience === void 0 ? apiBase(n$2.issuer) : n$2.audience || null;
	return createDeviceLogin({
		...n$2,
		fetch: n(n$2.fetch ?? globalThis.fetch.bind(globalThis), r)
	});
}
var c = {
	"/api/auth/device/code": `/device/code`,
	"/api/auth/oauth2/token": `/device/token`,
	"/api/auth/oauth2/revoke": `/device/revoke`
};
function l(e, t, n = globalThis.fetch.bind(globalThis)) {
	let r = new URL(e).origin, i = new URL(t), a = i.pathname === `/` ? `/api/auth` : i.pathname.replace(/\/$/, ``);
	return (async (e, t) => {
		let o = new URL(e instanceof Request ? e.url : e), s = o.origin === r ? c[o.pathname] : void 0;
		return n(s ? new URL(`${a}${s}`, i.origin) : e, t);
	});
}
// node_modules/.pnpm/aui-auth@0.3.0_next@16.4.6_@babel+core@7.29.13_supports-color@10.2.2__@playwright+test@_64bef24b62dd7cb2a29dd90d1656d82f/node_modules/aui-auth/dist/cli.js
function _(e, t) {
	let r = i().XDG_CONFIG_HOME ?? join(homedir(), `.config`), i$1 = encodeURIComponent(`${new URL(e).origin} ${t}`);
	return join(r, `aui`, `credentials`, `${i$1}.json`);
}
async function v(e) {
	let t;
	try {
		t = await readFile(e, `utf8`);
	} catch (e) {
		if (e.code === `ENOENT`) return null;
		throw e;
	}
	try {
		return JSON.parse(t);
	} catch {
		return null;
	}
}
async function y(t, n) {
	await mkdir(dirname(t), {
		recursive: !0,
		mode: 448
	});
	let r = `${t}.${t$2(8)}.tmp`;
	await writeFile(r, JSON.stringify(n, null, 2), { mode: 384 }), await chmod(r, 384), await rename(r, t);
}
function b(e) {
	let t = e.file ?? _(e.issuer, e.clientId), n = s({
		issuer: e.issuer,
		clientId: e.clientId,
		audience: e.audience ?? n$1(e.clientId),
		scope: e.scope ?? `openid profile email offline_access`,
		deviceName: (e.deviceName ?? hostname()).trim().slice(0, 64),
		fetch: e.app ? l(e.issuer, e.app, e.fetch) : e.fetch,
		sleep: e.sleep
	}), s$1 = null;
	async function c() {
		let e = await v(t);
		if (!e) return null;
		try {
			let r = await n.ensureFresh(e);
			return r !== e && await y(t, r), r.tokens.accessToken;
		} catch (e) {
			if (!isAccessDenied(e)) throw e;
		}
		return (await v(t))?.tokens.refreshToken === e.tokens.refreshToken ? (await rm(t, { force: !0 }), null) : c();
	}
	return {
		async login(e, r) {
			let i = await n.start();
			await e(i);
			let a = await n.wait(i, { signal: r });
			return await y(t, a), a.user;
		},
		token() {
			return s$1 ??= c().finally(() => {
				s$1 = null;
			}), s$1;
		},
		async whoami() {
			return (await v(t))?.user ?? null;
		},
		async logout() {
			let e = await v(t);
			if (e) try {
				await n.revoke(e);
			} finally {
				await rm(t, { force: !0 });
			}
		}
	};
}
// packages/appos-cli/src/edition.ts
/**
* Which CLI runs the Board module's code: this one, the appOS CLI. The Board CLI's own copy of this file
* (assistant-ui/board packages/cli/src/edition.ts) says "board" and what asks it; `pnpm sync:board` leaves this one out.
*/
/** `cli` is also the command, as the CLI's own lines name it. */
var edition = { cli: "appos" };
/** The appOS CLI runs this code. */
var appos = () => edition.cli === "appos";
// packages/appos-cli/src/config.ts
/**
* What the client keeps on this machine, under `~/.config/board` (`BOARD_CONFIG_DIR` moves it); the appOS CLI's under
* `~/.config/appos` (`APPOS_CONFIG_DIR`, edition.ts), which its first command copies from `~/.config/board`:
* - `boards.json`: the boards attached here, prefix → actor URL (its CLI URL, by its id: a rename or a move of its file
*   doesn't change it; never its address, address.ts). The client's own list; no board stores another's address.
* - `positions.json`: how far each agent has read each board's events lane. The client owns its position.
* - `opened.json`: which session's stream last started with what already waited on its agent on each board (stream.ts).
* - `sessions/<session>.json`: which agent a harness session is (a session agent is itself; a named agent keeps its id).
* - `joined/<session>.json`, `plugins/<session>.json`: a session that joined the board, and one whose SessionStart ran
*   the board plugin's hooks (join.ts, AUI-489: a session with the plugin is dormant until it joins).
* - `tokens.json`: cached app tokens (0600, auth.ts).
* - `hosts.json`: the issuer each host named at its last sign-in (auth.ts).
* - `update-nudge.json`: when this machine last said a newer board CLI is out, and that the CLI moved to appOS (update.ts).
* - `update-check.json`, `update-news.json`, `update.lock`: when this CLI last checked its boards for a newer one, what
*   the background update left to say, and the lock that keeps it to one at a time (self-update.ts).
* - `devices.json`, `nonces/`, `delivered/`, `signed-files.json`: the devices paired here before AUI-738 (only whether
*   the check is on: the keys are harnessd's), the signatures seen (a file each), what each agent was handed as it
*   came, and the hashes signed messages gave their files (trust.ts, AUI-465).
* - `coding-agent.json`: the coding agent last picked in `board agent`'s picker, its default next time (AUI-488).
*/
var configDir = () => (appos() ? process.env.APPOS_CONFIG_DIR : process.env.BOARD_CONFIG_DIR) ?? join(process.env.XDG_CONFIG_HOME ?? join(homedir(), ".config"), appos() ? "appos" : "board");
function readJson(file, fallback) {
	try {
		return JSON.parse(readFileSync(file, "utf8"));
	} catch {
		return fallback;
	}
}
/** Written to a sibling and renamed, so a reader never sees half a file. */
function writeJson(file, value, mode = 384) {
	mkdirSync(dirname(file), {
		recursive: true,
		mode: 448
	});
	const temporary = `${file}.${process.pid}.${Date.now()}.tmp`;
	writeFileSync(temporary, `${JSON.stringify(value, null, 2)}\n`, { mode });
	chmodSync(temporary, mode);
	renameSync(temporary, file);
}
// packages/appos-cli/src/auth.ts
/**
* Sign-in. A board lives on a host, and the board's URL names it: the CLI signs in with that host and nobody else.
* Every appOS host serves the same door for a CLI (appOS docs/host-contract.md, "People" and "Clients"):
* - the device grant (`/api/auth/device/*`) on the host's own origin, so the person approves the code where the host
*   says (`aui-auth/cli` with the host's origin as client and app, and as audience, except on a personal host: `auth`);
* - the issuer whose userinfo names the person: the one the host's `/.well-known/oauth-protected-resource` lists
*   (RFC 9728, `authorization_servers`), else the host itself (a personal host is its own provider);
* - `POST <host>/api/cloud/cli/token`, which trades the device access token for an app token for one actor.
* Logins are kept in `~/.config/aui/credentials/` (0600), per issuer and host, and on a personal host per app (`auth`);
* app tokens last an hour, so one is cached per board and replaced five minutes before it expires. The device access
* token lasts ten minutes and is renewed with the refresh token, which rotates on every use; `guardRefresh` keeps a
* renewal from ending a login it shouldn't.
*
* A local development board (`board dev-server`) takes no sign-in: the entry names the member to act as.
*
* One module for every CLI that signs in with an appOS host: this one, the harvest CLI (apps/harvest/cli) and the Board
* CLI (assistant-ui/board packages/cli, whose copy its `pnpm sync:appos` makes from here). Change it here. It needs
* nothing of its CLI but config.ts's folder, its JSON files and a board's entry (`configDir`, `readJson`, `writeJson`,
* `BoardEntry`).
*/
var hostsFile = () => join(configDir(), "hosts.json");
var hostIssuer = (host) => readJson(hostsFile(), {})[host]?.issuer;
function saveHostIssuer(host, issuer) {
	const all = readJson(hostsFile(), {});
	if (all[host]?.issuer === issuer) return;
	all[host] = { issuer };
	writeJson(hostsFile(), all);
}
var isLoopback = (url) => {
	const host = new URL(url).hostname;
	return host === "localhost" || host === "127.0.0.1" || host === "[::1]";
};
/** A host's origin from a board's URL, or from the host's own URL. */
var hostOf = (url) => new URL(url).origin;
/** The Board's app in appOS. */
var BOARD_APP = "did:web:assistant-ui.com:apps:board";
/** The app a URL names: an actor's CLI URL's (`…/api/cloud/cli/app/<DID>/…`) or a page's (`/a/<DID>/…`); else the Board. */
function appIn(url) {
	const path = new URL(url).pathname;
	const named = /\/api\/cloud\/cli\/app\/([^/]+)/.exec(path) ?? /^\/a\/([^/]+)\//.exec(path);
	try {
		const did = named ? decodeURIComponent(named[1]) : "";
		if (did.startsWith("did:")) return did;
	} catch {}
	return BOARD_APP;
}
/** The issuer a host names (RFC 9728), or the host itself when it names none. Checked again at each sign-in. */
async function discoverIssuer(host, fetcher = fetch) {
	let issuer = host;
	try {
		const response = await fetcher(`${host}/.well-known/oauth-protected-resource`, { headers: { accept: "application/json" } });
		if (response.ok && (response.headers.get("content-type") ?? "").includes("json")) {
			const named = (await response.json()).authorization_servers;
			const first = Array.isArray(named) && typeof named[0] === "string" ? new URL(named[0]) : void 0;
			if (first && (first.protocol === "https:" || first.protocol === "http:" && isLoopback(first.href))) issuer = first.origin;
		}
	} catch {}
	saveHostIssuer(host, issuer);
	return issuer;
}
/** How long a renewal that got no answer waits before its one retry. */
var REFRESH_RETRY_MS = 1e3;
/** The token endpoint's answers that end a login: the refresh token itself was refused. */
var REFUSALS = /* @__PURE__ */ new Set([
	"invalid_grant",
	"invalid_token",
	"access_denied"
]);
var pause = (ms) => new Promise((done) => setTimeout(done, ms));
/** Hosts whose renewal was refused in this process, so the next message can say so. */
var refusedHosts = /* @__PURE__ */ new Set();
function isRefresh(init) {
	const body = init?.body;
	return (typeof body === "string" || body instanceof URLSearchParams) && new URLSearchParams(body.toString()).get("grant_type") === "refresh_token";
}
/**
* The fetch a host's sign-in renews through. aui-auth forgets the stored login when a renewal is answered with any 4xx
* twice, and accounts revokes every one of the person's logins with this host when a spent refresh token comes back
* after its 60-second grace. So:
* - only an OAuth refusal (400 or 401 with `invalid_grant`, `invalid_token` or `access_denied`) reads as one; any other
*   4xx (a route lost in a deploy, a proxy's page, the host's own client refused) answers as a 503, which keeps the login;
* - a renewal that got no answer, or a 5xx, is tried once more a second later: inside the grace the same refresh token
*   gets the same answer, so an answer lost on the way costs nothing.
*/
function guardRefresh(host, fetcher = fetch, sleep = pause) {
	return (async (input, init) => {
		if (!isRefresh(init)) return fetcher(input, init);
		const once = () => fetcher(input, init).catch((error) => error instanceof Error ? error : new Error(String(error)));
		let response = await once();
		if (response instanceof Error || response.status >= 500) {
			await sleep(REFRESH_RETRY_MS);
			response = await once();
		}
		if (response instanceof Error) throw response;
		if (response.ok) refusedHosts.delete(host);
		if (response.ok || response.status >= 500 || [
			408,
			425,
			429
		].includes(response.status)) return response;
		const code = (await response.clone().json().catch(() => null))?.error;
		if ((response.status === 400 || response.status === 401) && typeof code === "string" && REFUSALS.has(code)) {
			refusedHosts.add(host);
			return response;
		}
		return Response.json({
			error: "temporarily_unavailable",
			error_description: `${host} answered a renewal with ${response.status}${typeof code === "string" ? ` ${code}` : ""}.`
		}, { status: 503 });
	});
}
/**
* The sign-in (`aui-auth/cli`) for the host of a URL, and the app the URL names (`appIn`), the host's issuer as last
* discovered (or discovered now). In the cloud one sign-in serves every app on the host. A host that is its own provider
* (a personal host) signs a CLI in as an agent for one app (appOS docs/host-contract.md, "People"), so there the CLI
* keeps one sign-in per app and names the app as the grant's resource, which the host's approve page shows. The one
* sign-in kept for such a host before still answers for an app that has none of its own, until it gets one (the host
* refuses it for any app but its own: `bearer`). Signing out ends the sign-in that answers for the app.
*/
async function auth(url, fetcher = fetch, sleep) {
	const host = hostOf(url);
	const issuer = hostIssuer(host) ?? await discoverIssuer(host, fetcher);
	const options = {
		issuer,
		clientId: host,
		app: host,
		fetch: guardRefresh(host, fetcher, sleep),
		...sleep && { sleep }
	};
	const hostWide = b({
		...options,
		audience: host
	});
	if (issuer !== host) return hostWide;
	const app = appIn(url);
	const file = _(issuer, `${host} ${app}`);
	const own = b({
		...options,
		audience: app,
		file
	});
	const current = () => existsSync(file) ? own : hostWide;
	return {
		login: (...args) => own.login(...args),
		token: () => current().token(),
		whoami: () => current().whoami(),
		logout: () => current().logout()
	};
}
var userName = (user) => {
	const u = user ?? {};
	return String(u.name ?? u.email ?? u.sub ?? "?");
};
/**
* Signs in with the host of a URL, for the app it names (`auth`): the host's issuer is looked up again, then the device
* grant runs on the host's origin, and `say` gets the link and the code to approve, then who signed in. The board
* command's `board login` and the harvest CLI's `harvest login` (appOS apps/harvest/cli) both run this.
*/
async function signIn(url, say) {
	const host = hostOf(url);
	await discoverIssuer(host);
	const user = await (await auth(url)).login((authorization) => {
		const a = authorization;
		say(`Open ${a.verificationUriComplete ?? a.verification_uri_complete ?? a.verificationUri ?? a.verification_uri} and confirm the code ${a.userCode ?? a.user_code}. Waiting…`);
	});
	say(`Signed in to ${host}${user ? ` as ${userName(user)}` : ""}.`);
}
/**
* What to sign in at for a URL (`board login <it>`): its host, where one sign-in serves every app (a host that names
* another provider) or for the Board; else, on a personal host, the URL itself, whose app the sign-in is for.
*/
function signInAt(url) {
	const host = hostOf(url);
	return (hostIssuer(host) ?? host) !== host || appIn(url) === "did:web:assistant-ui.com:apps:board" ? host : url;
}
/**
* Runs a renewal to the end even if the process is asked to stop meanwhile: a refresh token spent at accounts but not
* yet saved here would come back later, after the grace, and end every login the person has with the host. The signal
* is delivered once the new tokens are on disk.
*/
async function unstoppable(work) {
	const signals = [
		"SIGINT",
		"SIGTERM",
		"SIGHUP"
	];
	const caught = [];
	const hold = (signal) => void caught.push(signal);
	const alone = signals.filter((signal) => process.listenerCount(signal) === 0);
	for (const signal of alone) process.on(signal, hold);
	try {
		return await work();
	} finally {
		for (const signal of alone) process.off(signal, hold);
		if (caught[0]) process.kill(process.pid, caught[0]);
	}
}
var SignedOut = class extends Error {
	constructor(host, message = host ? `Not signed in to ${host}. Run: board login ${host}` : "Not signed in. Run: board login") {
		super(message);
	}
};
/** Signed out because the host refused to renew the login just now. */
var ended = (url) => new SignedOut(hostOf(url), `${hostOf(url)} ended this sign-in: it refused to renew it. Sign in again: board login ${signInAt(url)}`);
/** The device login's access token for a URL's host and app (`auth`), renewed when due: what the host's CLI routes take. */
async function deviceToken(url, fetcher = fetch, sleep) {
	const login = await auth(url, fetcher, sleep);
	const access = await unstoppable(() => login.token());
	if (!access) throw refusedHosts.has(hostOf(url)) ? ended(url) : new SignedOut(signInAt(url));
	return access;
}
// node_modules/.pnpm/cborg@1.10.2/node_modules/cborg/esm/lib/is.js
var typeofs = [
	"string",
	"number",
	"bigint",
	"symbol"
];
var objectTypeNames = [
	"Function",
	"Generator",
	"AsyncGenerator",
	"GeneratorFunction",
	"AsyncGeneratorFunction",
	"AsyncFunction",
	"Observable",
	"Array",
	"Buffer",
	"Object",
	"RegExp",
	"Date",
	"Error",
	"Map",
	"Set",
	"WeakMap",
	"WeakSet",
	"ArrayBuffer",
	"SharedArrayBuffer",
	"DataView",
	"Promise",
	"URL",
	"HTMLElement",
	"Int8Array",
	"Uint8Array",
	"Uint8ClampedArray",
	"Int16Array",
	"Uint16Array",
	"Int32Array",
	"Uint32Array",
	"Float32Array",
	"Float64Array",
	"BigInt64Array",
	"BigUint64Array"
];
function is(value) {
	if (value === null) return "null";
	if (value === void 0) return "undefined";
	if (value === true || value === false) return "boolean";
	const typeOf = typeof value;
	if (typeofs.includes(typeOf)) return typeOf;
	if (typeOf === "function") return "Function";
	if (Array.isArray(value)) return "Array";
	if (isBuffer$1(value)) return "Buffer";
	const objectType = getObjectType(value);
	if (objectType) return objectType;
	return "Object";
}
function isBuffer$1(value) {
	return value && value.constructor && value.constructor.isBuffer && value.constructor.isBuffer.call(null, value);
}
function getObjectType(value) {
	const objectTypeName = Object.prototype.toString.call(value).slice(8, -1);
	if (objectTypeNames.includes(objectTypeName)) return objectTypeName;
}
// node_modules/.pnpm/cborg@1.10.2/node_modules/cborg/esm/lib/token.js
var Type = class {
	constructor(major, name, terminal) {
		this.major = major;
		this.majorEncoded = major << 5;
		this.name = name;
		this.terminal = terminal;
	}
	toString() {
		return `Type[${this.major}].${this.name}`;
	}
	compare(typ) {
		return this.major < typ.major ? -1 : this.major > typ.major ? 1 : 0;
	}
};
Type.uint = new Type(0, "uint", true);
Type.negint = new Type(1, "negint", true);
Type.bytes = new Type(2, "bytes", true);
Type.string = new Type(3, "string", true);
Type.array = new Type(4, "array", false);
Type.map = new Type(5, "map", false);
Type.tag = new Type(6, "tag", false);
Type.float = new Type(7, "float", true);
Type.false = new Type(7, "false", true);
Type.true = new Type(7, "true", true);
Type.null = new Type(7, "null", true);
Type.undefined = new Type(7, "undefined", true);
Type.break = new Type(7, "break", true);
var Token = class {
	constructor(type, value, encodedLength) {
		this.type = type;
		this.value = value;
		this.encodedLength = encodedLength;
		this.encodedBytes = void 0;
		this.byteValue = void 0;
	}
	toString() {
		return `Token[${this.type}].${this.value}`;
	}
};
// node_modules/.pnpm/cborg@1.10.2/node_modules/cborg/esm/lib/byte-utils.js
var useBuffer = globalThis.process && !globalThis.process.browser && globalThis.Buffer && typeof globalThis.Buffer.isBuffer === "function";
var textDecoder = new TextDecoder();
var textEncoder = new TextEncoder();
function isBuffer(buf) {
	return useBuffer && globalThis.Buffer.isBuffer(buf);
}
function asU8A(buf) {
	if (!(buf instanceof Uint8Array)) return Uint8Array.from(buf);
	return isBuffer(buf) ? new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength) : buf;
}
var toString = useBuffer ? (bytes, start, end) => {
	return end - start > 64 ? globalThis.Buffer.from(bytes.subarray(start, end)).toString("utf8") : utf8Slice(bytes, start, end);
} : (bytes, start, end) => {
	return end - start > 64 ? textDecoder.decode(bytes.subarray(start, end)) : utf8Slice(bytes, start, end);
};
var fromString = useBuffer ? (string) => {
	return string.length > 64 ? globalThis.Buffer.from(string) : utf8ToBytes(string);
} : (string) => {
	return string.length > 64 ? textEncoder.encode(string) : utf8ToBytes(string);
};
var fromArray = (arr) => {
	return Uint8Array.from(arr);
};
var slice = useBuffer ? (bytes, start, end) => {
	if (isBuffer(bytes)) return new Uint8Array(bytes.subarray(start, end));
	return bytes.slice(start, end);
} : (bytes, start, end) => {
	return bytes.slice(start, end);
};
var concat = useBuffer ? (chunks, length) => {
	chunks = chunks.map((c) => c instanceof Uint8Array ? c : globalThis.Buffer.from(c));
	return asU8A(globalThis.Buffer.concat(chunks, length));
} : (chunks, length) => {
	const out = new Uint8Array(length);
	let off = 0;
	for (let b of chunks) {
		if (off + b.length > out.length) b = b.subarray(0, out.length - off);
		out.set(b, off);
		off += b.length;
	}
	return out;
};
var alloc = useBuffer ? (size) => {
	return globalThis.Buffer.allocUnsafe(size);
} : (size) => {
	return new Uint8Array(size);
};
function compare(b1, b2) {
	if (isBuffer(b1) && isBuffer(b2)) return b1.compare(b2);
	for (let i = 0; i < b1.length; i++) {
		if (b1[i] === b2[i]) continue;
		return b1[i] < b2[i] ? -1 : 1;
	}
	return 0;
}
function utf8ToBytes(string, units = 1e400) {
	let codePoint;
	const length = string.length;
	let leadSurrogate = null;
	const bytes = [];
	for (let i = 0; i < length; ++i) {
		codePoint = string.charCodeAt(i);
		if (codePoint > 55295 && codePoint < 57344) {
			if (!leadSurrogate) {
				if (codePoint > 56319) {
					if ((units -= 3) > -1) bytes.push(239, 191, 189);
					continue;
				} else if (i + 1 === length) {
					if ((units -= 3) > -1) bytes.push(239, 191, 189);
					continue;
				}
				leadSurrogate = codePoint;
				continue;
			}
			if (codePoint < 56320) {
				if ((units -= 3) > -1) bytes.push(239, 191, 189);
				leadSurrogate = codePoint;
				continue;
			}
			codePoint = (leadSurrogate - 55296 << 10 | codePoint - 56320) + 65536;
		} else if (leadSurrogate) {
			if ((units -= 3) > -1) bytes.push(239, 191, 189);
		}
		leadSurrogate = null;
		if (codePoint < 128) {
			if ((units -= 1) < 0) break;
			bytes.push(codePoint);
		} else if (codePoint < 2048) {
			if ((units -= 2) < 0) break;
			bytes.push(codePoint >> 6 | 192, codePoint & 63 | 128);
		} else if (codePoint < 65536) {
			if ((units -= 3) < 0) break;
			bytes.push(codePoint >> 12 | 224, codePoint >> 6 & 63 | 128, codePoint & 63 | 128);
		} else if (codePoint < 1114112) {
			if ((units -= 4) < 0) break;
			bytes.push(codePoint >> 18 | 240, codePoint >> 12 & 63 | 128, codePoint >> 6 & 63 | 128, codePoint & 63 | 128);
		} else throw new Error("Invalid code point");
	}
	return bytes;
}
function utf8Slice(buf, offset, end) {
	const res = [];
	while (offset < end) {
		const firstByte = buf[offset];
		let codePoint = null;
		let bytesPerSequence = firstByte > 239 ? 4 : firstByte > 223 ? 3 : firstByte > 191 ? 2 : 1;
		if (offset + bytesPerSequence <= end) {
			let secondByte, thirdByte, fourthByte, tempCodePoint;
			switch (bytesPerSequence) {
				case 1:
					if (firstByte < 128) codePoint = firstByte;
					break;
				case 2:
					secondByte = buf[offset + 1];
					if ((secondByte & 192) === 128) {
						tempCodePoint = (firstByte & 31) << 6 | secondByte & 63;
						if (tempCodePoint > 127) codePoint = tempCodePoint;
					}
					break;
				case 3:
					secondByte = buf[offset + 1];
					thirdByte = buf[offset + 2];
					if ((secondByte & 192) === 128 && (thirdByte & 192) === 128) {
						tempCodePoint = (firstByte & 15) << 12 | (secondByte & 63) << 6 | thirdByte & 63;
						if (tempCodePoint > 2047 && (tempCodePoint < 55296 || tempCodePoint > 57343)) codePoint = tempCodePoint;
					}
					break;
				case 4:
					secondByte = buf[offset + 1];
					thirdByte = buf[offset + 2];
					fourthByte = buf[offset + 3];
					if ((secondByte & 192) === 128 && (thirdByte & 192) === 128 && (fourthByte & 192) === 128) {
						tempCodePoint = (firstByte & 15) << 18 | (secondByte & 63) << 12 | (thirdByte & 63) << 6 | fourthByte & 63;
						if (tempCodePoint > 65535 && tempCodePoint < 1114112) codePoint = tempCodePoint;
					}
			}
		}
		if (codePoint === null) {
			codePoint = 65533;
			bytesPerSequence = 1;
		} else if (codePoint > 65535) {
			codePoint -= 65536;
			res.push(codePoint >>> 10 & 1023 | 55296);
			codePoint = 56320 | codePoint & 1023;
		}
		res.push(codePoint);
		offset += bytesPerSequence;
	}
	return decodeCodePointsArray(res);
}
var MAX_ARGUMENTS_LENGTH = 4096;
function decodeCodePointsArray(codePoints) {
	const len = codePoints.length;
	if (len <= MAX_ARGUMENTS_LENGTH) return String.fromCharCode.apply(String, codePoints);
	let res = "";
	let i = 0;
	while (i < len) res += String.fromCharCode.apply(String, codePoints.slice(i, i += MAX_ARGUMENTS_LENGTH));
	return res;
}
// node_modules/.pnpm/cborg@1.10.2/node_modules/cborg/esm/lib/bl.js
var defaultChunkSize = 256;
var Bl = class {
	constructor(chunkSize = defaultChunkSize) {
		this.chunkSize = chunkSize;
		this.cursor = 0;
		this.maxCursor = -1;
		this.chunks = [];
		this._initReuseChunk = null;
	}
	reset() {
		this.cursor = 0;
		this.maxCursor = -1;
		if (this.chunks.length) this.chunks = [];
		if (this._initReuseChunk !== null) {
			this.chunks.push(this._initReuseChunk);
			this.maxCursor = this._initReuseChunk.length - 1;
		}
	}
	push(bytes) {
		let topChunk = this.chunks[this.chunks.length - 1];
		if (this.cursor + bytes.length <= this.maxCursor + 1) {
			const chunkPos = topChunk.length - (this.maxCursor - this.cursor) - 1;
			topChunk.set(bytes, chunkPos);
		} else {
			if (topChunk) {
				const chunkPos = topChunk.length - (this.maxCursor - this.cursor) - 1;
				if (chunkPos < topChunk.length) {
					this.chunks[this.chunks.length - 1] = topChunk.subarray(0, chunkPos);
					this.maxCursor = this.cursor - 1;
				}
			}
			if (bytes.length < 64 && bytes.length < this.chunkSize) {
				topChunk = alloc(this.chunkSize);
				this.chunks.push(topChunk);
				this.maxCursor += topChunk.length;
				if (this._initReuseChunk === null) this._initReuseChunk = topChunk;
				topChunk.set(bytes, 0);
			} else {
				this.chunks.push(bytes);
				this.maxCursor += bytes.length;
			}
		}
		this.cursor += bytes.length;
	}
	toBytes(reset = false) {
		let byts;
		if (this.chunks.length === 1) {
			const chunk = this.chunks[0];
			if (reset && this.cursor > chunk.length / 2) {
				byts = this.cursor === chunk.length ? chunk : chunk.subarray(0, this.cursor);
				this._initReuseChunk = null;
				this.chunks = [];
			} else byts = slice(chunk, 0, this.cursor);
		} else byts = concat(this.chunks, this.cursor);
		if (reset) this.reset();
		return byts;
	}
};
// node_modules/.pnpm/cborg@1.10.2/node_modules/cborg/esm/lib/common.js
var decodeErrPrefix = "CBOR decode error:";
var encodeErrPrefix = "CBOR encode error:";
var uintMinorPrefixBytes = [];
uintMinorPrefixBytes[23] = 1;
uintMinorPrefixBytes[24] = 2;
uintMinorPrefixBytes[25] = 3;
uintMinorPrefixBytes[26] = 5;
uintMinorPrefixBytes[27] = 9;
function assertEnoughData(data, pos, need) {
	if (data.length - pos < need) throw new Error(`${decodeErrPrefix} not enough data for type`);
}
// node_modules/.pnpm/cborg@1.10.2/node_modules/cborg/esm/lib/0uint.js
var uintBoundaries = [
	24,
	256,
	65536,
	4294967296,
	BigInt("18446744073709551616")
];
function readUint8(data, offset, options) {
	assertEnoughData(data, offset, 1);
	const value = data[offset];
	if (options.strict === true && value < uintBoundaries[0]) throw new Error(`${decodeErrPrefix} integer encoded in more bytes than necessary (strict decode)`);
	return value;
}
function readUint16(data, offset, options) {
	assertEnoughData(data, offset, 2);
	const value = data[offset] << 8 | data[offset + 1];
	if (options.strict === true && value < uintBoundaries[1]) throw new Error(`${decodeErrPrefix} integer encoded in more bytes than necessary (strict decode)`);
	return value;
}
function readUint32(data, offset, options) {
	assertEnoughData(data, offset, 4);
	const value = data[offset] * 16777216 + (data[offset + 1] << 16) + (data[offset + 2] << 8) + data[offset + 3];
	if (options.strict === true && value < uintBoundaries[2]) throw new Error(`${decodeErrPrefix} integer encoded in more bytes than necessary (strict decode)`);
	return value;
}
function readUint64(data, offset, options) {
	assertEnoughData(data, offset, 8);
	const hi = data[offset] * 16777216 + (data[offset + 1] << 16) + (data[offset + 2] << 8) + data[offset + 3];
	const lo = data[offset + 4] * 16777216 + (data[offset + 5] << 16) + (data[offset + 6] << 8) + data[offset + 7];
	const value = (BigInt(hi) << BigInt(32)) + BigInt(lo);
	if (options.strict === true && value < uintBoundaries[3]) throw new Error(`${decodeErrPrefix} integer encoded in more bytes than necessary (strict decode)`);
	if (value <= Number.MAX_SAFE_INTEGER) return Number(value);
	if (options.allowBigInt === true) return value;
	throw new Error(`${decodeErrPrefix} integers outside of the safe integer range are not supported`);
}
function decodeUint8(data, pos, _minor, options) {
	return new Token(Type.uint, readUint8(data, pos + 1, options), 2);
}
function decodeUint16(data, pos, _minor, options) {
	return new Token(Type.uint, readUint16(data, pos + 1, options), 3);
}
function decodeUint32(data, pos, _minor, options) {
	return new Token(Type.uint, readUint32(data, pos + 1, options), 5);
}
function decodeUint64(data, pos, _minor, options) {
	return new Token(Type.uint, readUint64(data, pos + 1, options), 9);
}
function encodeUint(buf, token) {
	return encodeUintValue(buf, 0, token.value);
}
function encodeUintValue(buf, major, uint) {
	if (uint < uintBoundaries[0]) {
		const nuint = Number(uint);
		buf.push([major | nuint]);
	} else if (uint < uintBoundaries[1]) {
		const nuint = Number(uint);
		buf.push([major | 24, nuint]);
	} else if (uint < uintBoundaries[2]) {
		const nuint = Number(uint);
		buf.push([
			major | 25,
			nuint >>> 8,
			nuint & 255
		]);
	} else if (uint < uintBoundaries[3]) {
		const nuint = Number(uint);
		buf.push([
			major | 26,
			nuint >>> 24 & 255,
			nuint >>> 16 & 255,
			nuint >>> 8 & 255,
			nuint & 255
		]);
	} else {
		const buint = BigInt(uint);
		if (buint < uintBoundaries[4]) {
			const set = [
				major | 27,
				0,
				0,
				0,
				0,
				0,
				0,
				0
			];
			let lo = Number(buint & BigInt(0xffffffff));
			let hi = Number(buint >> BigInt(32) & BigInt(0xffffffff));
			set[8] = lo & 255;
			lo = lo >> 8;
			set[7] = lo & 255;
			lo = lo >> 8;
			set[6] = lo & 255;
			lo = lo >> 8;
			set[5] = lo & 255;
			set[4] = hi & 255;
			hi = hi >> 8;
			set[3] = hi & 255;
			hi = hi >> 8;
			set[2] = hi & 255;
			hi = hi >> 8;
			set[1] = hi & 255;
			buf.push(set);
		} else throw new Error(`${decodeErrPrefix} encountered BigInt larger than allowable range`);
	}
}
encodeUint.encodedSize = function encodedSize(token) {
	return encodeUintValue.encodedSize(token.value);
};
encodeUintValue.encodedSize = function encodedSize(uint) {
	if (uint < uintBoundaries[0]) return 1;
	if (uint < uintBoundaries[1]) return 2;
	if (uint < uintBoundaries[2]) return 3;
	if (uint < uintBoundaries[3]) return 5;
	return 9;
};
encodeUint.compareTokens = function compareTokens(tok1, tok2) {
	return tok1.value < tok2.value ? -1 : tok1.value > tok2.value ? 1 : 0;
};
// node_modules/.pnpm/cborg@1.10.2/node_modules/cborg/esm/lib/1negint.js
function decodeNegint8(data, pos, _minor, options) {
	return new Token(Type.negint, -1 - readUint8(data, pos + 1, options), 2);
}
function decodeNegint16(data, pos, _minor, options) {
	return new Token(Type.negint, -1 - readUint16(data, pos + 1, options), 3);
}
function decodeNegint32(data, pos, _minor, options) {
	return new Token(Type.negint, -1 - readUint32(data, pos + 1, options), 5);
}
var neg1b = BigInt(-1);
var pos1b = BigInt(1);
function decodeNegint64(data, pos, _minor, options) {
	const int = readUint64(data, pos + 1, options);
	if (typeof int !== "bigint") {
		const value = -1 - int;
		if (value >= Number.MIN_SAFE_INTEGER) return new Token(Type.negint, value, 9);
	}
	if (options.allowBigInt !== true) throw new Error(`${decodeErrPrefix} integers outside of the safe integer range are not supported`);
	return new Token(Type.negint, neg1b - BigInt(int), 9);
}
function encodeNegint(buf, token) {
	const negint = token.value;
	const unsigned = typeof negint === "bigint" ? negint * neg1b - pos1b : negint * -1 - 1;
	encodeUintValue(buf, token.type.majorEncoded, unsigned);
}
encodeNegint.encodedSize = function encodedSize(token) {
	const negint = token.value;
	const unsigned = typeof negint === "bigint" ? negint * neg1b - pos1b : negint * -1 - 1;
	if (unsigned < uintBoundaries[0]) return 1;
	if (unsigned < uintBoundaries[1]) return 2;
	if (unsigned < uintBoundaries[2]) return 3;
	if (unsigned < uintBoundaries[3]) return 5;
	return 9;
};
encodeNegint.compareTokens = function compareTokens(tok1, tok2) {
	return tok1.value < tok2.value ? 1 : tok1.value > tok2.value ? -1 : 0;
};
// node_modules/.pnpm/cborg@1.10.2/node_modules/cborg/esm/lib/2bytes.js
function toToken$3(data, pos, prefix, length) {
	assertEnoughData(data, pos, prefix + length);
	const buf = slice(data, pos + prefix, pos + prefix + length);
	return new Token(Type.bytes, buf, prefix + length);
}
function decodeBytesCompact(data, pos, minor, _options) {
	return toToken$3(data, pos, 1, minor);
}
function decodeBytes8(data, pos, _minor, options) {
	return toToken$3(data, pos, 2, readUint8(data, pos + 1, options));
}
function decodeBytes16(data, pos, _minor, options) {
	return toToken$3(data, pos, 3, readUint16(data, pos + 1, options));
}
function decodeBytes32(data, pos, _minor, options) {
	return toToken$3(data, pos, 5, readUint32(data, pos + 1, options));
}
function decodeBytes64(data, pos, _minor, options) {
	const l = readUint64(data, pos + 1, options);
	if (typeof l === "bigint") throw new Error(`${decodeErrPrefix} 64-bit integer bytes lengths not supported`);
	return toToken$3(data, pos, 9, l);
}
function tokenBytes(token) {
	if (token.encodedBytes === void 0) token.encodedBytes = token.type === Type.string ? fromString(token.value) : token.value;
	return token.encodedBytes;
}
function encodeBytes(buf, token) {
	const bytes = tokenBytes(token);
	encodeUintValue(buf, token.type.majorEncoded, bytes.length);
	buf.push(bytes);
}
encodeBytes.encodedSize = function encodedSize(token) {
	const bytes = tokenBytes(token);
	return encodeUintValue.encodedSize(bytes.length) + bytes.length;
};
encodeBytes.compareTokens = function compareTokens(tok1, tok2) {
	return compareBytes(tokenBytes(tok1), tokenBytes(tok2));
};
function compareBytes(b1, b2) {
	return b1.length < b2.length ? -1 : b1.length > b2.length ? 1 : compare(b1, b2);
}
// node_modules/.pnpm/cborg@1.10.2/node_modules/cborg/esm/lib/3string.js
function toToken$2(data, pos, prefix, length, options) {
	const totLength = prefix + length;
	assertEnoughData(data, pos, totLength);
	const tok = new Token(Type.string, toString(data, pos + prefix, pos + totLength), totLength);
	if (options.retainStringBytes === true) tok.byteValue = slice(data, pos + prefix, pos + totLength);
	return tok;
}
function decodeStringCompact(data, pos, minor, options) {
	return toToken$2(data, pos, 1, minor, options);
}
function decodeString8(data, pos, _minor, options) {
	return toToken$2(data, pos, 2, readUint8(data, pos + 1, options), options);
}
function decodeString16(data, pos, _minor, options) {
	return toToken$2(data, pos, 3, readUint16(data, pos + 1, options), options);
}
function decodeString32(data, pos, _minor, options) {
	return toToken$2(data, pos, 5, readUint32(data, pos + 1, options), options);
}
function decodeString64(data, pos, _minor, options) {
	const l = readUint64(data, pos + 1, options);
	if (typeof l === "bigint") throw new Error(`${decodeErrPrefix} 64-bit integer string lengths not supported`);
	return toToken$2(data, pos, 9, l, options);
}
var encodeString = encodeBytes;
// node_modules/.pnpm/cborg@1.10.2/node_modules/cborg/esm/lib/4array.js
function toToken$1(_data, _pos, prefix, length) {
	return new Token(Type.array, length, prefix);
}
function decodeArrayCompact(data, pos, minor, _options) {
	return toToken$1(data, pos, 1, minor);
}
function decodeArray8(data, pos, _minor, options) {
	return toToken$1(data, pos, 2, readUint8(data, pos + 1, options));
}
function decodeArray16(data, pos, _minor, options) {
	return toToken$1(data, pos, 3, readUint16(data, pos + 1, options));
}
function decodeArray32(data, pos, _minor, options) {
	return toToken$1(data, pos, 5, readUint32(data, pos + 1, options));
}
function decodeArray64(data, pos, _minor, options) {
	const l = readUint64(data, pos + 1, options);
	if (typeof l === "bigint") throw new Error(`${decodeErrPrefix} 64-bit integer array lengths not supported`);
	return toToken$1(data, pos, 9, l);
}
function decodeArrayIndefinite(data, pos, _minor, options) {
	if (options.allowIndefinite === false) throw new Error(`${decodeErrPrefix} indefinite length items not allowed`);
	return toToken$1(data, pos, 1, 1e400);
}
function encodeArray(buf, token) {
	encodeUintValue(buf, Type.array.majorEncoded, token.value);
}
encodeArray.compareTokens = encodeUint.compareTokens;
encodeArray.encodedSize = function encodedSize(token) {
	return encodeUintValue.encodedSize(token.value);
};
// node_modules/.pnpm/cborg@1.10.2/node_modules/cborg/esm/lib/5map.js
function toToken(_data, _pos, prefix, length) {
	return new Token(Type.map, length, prefix);
}
function decodeMapCompact(data, pos, minor, _options) {
	return toToken(data, pos, 1, minor);
}
function decodeMap8(data, pos, _minor, options) {
	return toToken(data, pos, 2, readUint8(data, pos + 1, options));
}
function decodeMap16(data, pos, _minor, options) {
	return toToken(data, pos, 3, readUint16(data, pos + 1, options));
}
function decodeMap32(data, pos, _minor, options) {
	return toToken(data, pos, 5, readUint32(data, pos + 1, options));
}
function decodeMap64(data, pos, _minor, options) {
	const l = readUint64(data, pos + 1, options);
	if (typeof l === "bigint") throw new Error(`${decodeErrPrefix} 64-bit integer map lengths not supported`);
	return toToken(data, pos, 9, l);
}
function decodeMapIndefinite(data, pos, _minor, options) {
	if (options.allowIndefinite === false) throw new Error(`${decodeErrPrefix} indefinite length items not allowed`);
	return toToken(data, pos, 1, 1e400);
}
function encodeMap(buf, token) {
	encodeUintValue(buf, Type.map.majorEncoded, token.value);
}
encodeMap.compareTokens = encodeUint.compareTokens;
encodeMap.encodedSize = function encodedSize(token) {
	return encodeUintValue.encodedSize(token.value);
};
// node_modules/.pnpm/cborg@1.10.2/node_modules/cborg/esm/lib/6tag.js
function decodeTagCompact(_data, _pos, minor, _options) {
	return new Token(Type.tag, minor, 1);
}
function decodeTag8(data, pos, _minor, options) {
	return new Token(Type.tag, readUint8(data, pos + 1, options), 2);
}
function decodeTag16(data, pos, _minor, options) {
	return new Token(Type.tag, readUint16(data, pos + 1, options), 3);
}
function decodeTag32(data, pos, _minor, options) {
	return new Token(Type.tag, readUint32(data, pos + 1, options), 5);
}
function decodeTag64(data, pos, _minor, options) {
	return new Token(Type.tag, readUint64(data, pos + 1, options), 9);
}
function encodeTag(buf, token) {
	encodeUintValue(buf, Type.tag.majorEncoded, token.value);
}
encodeTag.compareTokens = encodeUint.compareTokens;
encodeTag.encodedSize = function encodedSize(token) {
	return encodeUintValue.encodedSize(token.value);
};
// node_modules/.pnpm/cborg@1.10.2/node_modules/cborg/esm/lib/7float.js
var MINOR_FALSE = 20;
var MINOR_TRUE = 21;
var MINOR_NULL = 22;
var MINOR_UNDEFINED = 23;
function decodeUndefined(_data, _pos, _minor, options) {
	if (options.allowUndefined === false) throw new Error(`${decodeErrPrefix} undefined values are not supported`);
	else if (options.coerceUndefinedToNull === true) return new Token(Type.null, null, 1);
	return new Token(Type.undefined, void 0, 1);
}
function decodeBreak(_data, _pos, _minor, options) {
	if (options.allowIndefinite === false) throw new Error(`${decodeErrPrefix} indefinite length items not allowed`);
	return new Token(Type.break, void 0, 1);
}
function createToken(value, bytes, options) {
	if (options) {
		if (options.allowNaN === false && Number.isNaN(value)) throw new Error(`${decodeErrPrefix} NaN values are not supported`);
		if (options.allowInfinity === false && (value === 1e400 || value === -1e400)) throw new Error(`${decodeErrPrefix} Infinity values are not supported`);
	}
	return new Token(Type.float, value, bytes);
}
function decodeFloat16(data, pos, _minor, options) {
	return createToken(readFloat16(data, pos + 1), 3, options);
}
function decodeFloat32(data, pos, _minor, options) {
	return createToken(readFloat32(data, pos + 1), 5, options);
}
function decodeFloat64(data, pos, _minor, options) {
	return createToken(readFloat64(data, pos + 1), 9, options);
}
function encodeFloat(buf, token, options) {
	const float = token.value;
	if (float === false) buf.push([Type.float.majorEncoded | MINOR_FALSE]);
	else if (float === true) buf.push([Type.float.majorEncoded | MINOR_TRUE]);
	else if (float === null) buf.push([Type.float.majorEncoded | MINOR_NULL]);
	else if (float === void 0) buf.push([Type.float.majorEncoded | MINOR_UNDEFINED]);
	else {
		let decoded;
		let success = false;
		if (!options || options.float64 !== true) {
			encodeFloat16(float);
			decoded = readFloat16(ui8a, 1);
			if (float === decoded || Number.isNaN(float)) {
				ui8a[0] = 249;
				buf.push(ui8a.slice(0, 3));
				success = true;
			} else {
				encodeFloat32(float);
				decoded = readFloat32(ui8a, 1);
				if (float === decoded) {
					ui8a[0] = 250;
					buf.push(ui8a.slice(0, 5));
					success = true;
				}
			}
		}
		if (!success) {
			encodeFloat64(float);
			decoded = readFloat64(ui8a, 1);
			ui8a[0] = 251;
			buf.push(ui8a.slice(0, 9));
		}
	}
}
encodeFloat.encodedSize = function encodedSize(token, options) {
	const float = token.value;
	if (float === false || float === true || float === null || float === void 0) return 1;
	if (!options || options.float64 !== true) {
		encodeFloat16(float);
		let decoded = readFloat16(ui8a, 1);
		if (float === decoded || Number.isNaN(float)) return 3;
		encodeFloat32(float);
		decoded = readFloat32(ui8a, 1);
		if (float === decoded) return 5;
	}
	return 9;
};
var buffer = /* @__PURE__ */ new ArrayBuffer(9);
var dataView = new DataView(buffer, 1);
var ui8a = new Uint8Array(buffer, 0);
function encodeFloat16(inp) {
	if (inp === 1e400) dataView.setUint16(0, 31744, false);
	else if (inp === -1e400) dataView.setUint16(0, 64512, false);
	else if (Number.isNaN(inp)) dataView.setUint16(0, 32256, false);
	else {
		dataView.setFloat32(0, inp);
		const valu32 = dataView.getUint32(0);
		const exponent = (valu32 & 0x7f800000) >> 23;
		const mantissa = valu32 & 8388607;
		if (exponent === 255) dataView.setUint16(0, 31744, false);
		else if (exponent === 0) dataView.setUint16(0, (inp & 0x80000000) >> 16 | mantissa >> 13, false);
		else {
			const logicalExponent = exponent - 127;
			if (logicalExponent < -24) dataView.setUint16(0, 0);
			else if (logicalExponent < -14) dataView.setUint16(0, (valu32 & 0x80000000) >> 16 | 1 << 24 + logicalExponent, false);
			else dataView.setUint16(0, (valu32 & 0x80000000) >> 16 | logicalExponent + 15 << 10 | mantissa >> 13, false);
		}
	}
}
function readFloat16(ui8a, pos) {
	if (ui8a.length - pos < 2) throw new Error(`${decodeErrPrefix} not enough data for float16`);
	const half = (ui8a[pos] << 8) + ui8a[pos + 1];
	if (half === 31744) return 1e400;
	if (half === 64512) return -1e400;
	if (half === 32256) return NaN;
	const exp = half >> 10 & 31;
	const mant = half & 1023;
	let val;
	if (exp === 0) val = mant * 2 ** -24;
	else if (exp !== 31) val = (mant + 1024) * 2 ** (exp - 25);
	else val = mant === 0 ? 1e400 : NaN;
	return half & 32768 ? -val : val;
}
function encodeFloat32(inp) {
	dataView.setFloat32(0, inp, false);
}
function readFloat32(ui8a, pos) {
	if (ui8a.length - pos < 4) throw new Error(`${decodeErrPrefix} not enough data for float32`);
	const offset = (ui8a.byteOffset || 0) + pos;
	return new DataView(ui8a.buffer, offset, 4).getFloat32(0, false);
}
function encodeFloat64(inp) {
	dataView.setFloat64(0, inp, false);
}
function readFloat64(ui8a, pos) {
	if (ui8a.length - pos < 8) throw new Error(`${decodeErrPrefix} not enough data for float64`);
	const offset = (ui8a.byteOffset || 0) + pos;
	return new DataView(ui8a.buffer, offset, 8).getFloat64(0, false);
}
encodeFloat.compareTokens = encodeUint.compareTokens;
// node_modules/.pnpm/cborg@1.10.2/node_modules/cborg/esm/lib/jump.js
function invalidMinor(data, pos, minor) {
	throw new Error(`${decodeErrPrefix} encountered invalid minor (${minor}) for major ${data[pos] >>> 5}`);
}
function errorer(msg) {
	return () => {
		throw new Error(`${decodeErrPrefix} ${msg}`);
	};
}
var jump = [];
for (let i = 0; i <= 23; i++) jump[i] = invalidMinor;
jump[24] = decodeUint8;
jump[25] = decodeUint16;
jump[26] = decodeUint32;
jump[27] = decodeUint64;
jump[28] = invalidMinor;
jump[29] = invalidMinor;
jump[30] = invalidMinor;
jump[31] = invalidMinor;
for (let i = 32; i <= 55; i++) jump[i] = invalidMinor;
jump[56] = decodeNegint8;
jump[57] = decodeNegint16;
jump[58] = decodeNegint32;
jump[59] = decodeNegint64;
jump[60] = invalidMinor;
jump[61] = invalidMinor;
jump[62] = invalidMinor;
jump[63] = invalidMinor;
for (let i = 64; i <= 87; i++) jump[i] = decodeBytesCompact;
jump[88] = decodeBytes8;
jump[89] = decodeBytes16;
jump[90] = decodeBytes32;
jump[91] = decodeBytes64;
jump[92] = invalidMinor;
jump[93] = invalidMinor;
jump[94] = invalidMinor;
jump[95] = errorer("indefinite length bytes/strings are not supported");
for (let i = 96; i <= 119; i++) jump[i] = decodeStringCompact;
jump[120] = decodeString8;
jump[121] = decodeString16;
jump[122] = decodeString32;
jump[123] = decodeString64;
jump[124] = invalidMinor;
jump[125] = invalidMinor;
jump[126] = invalidMinor;
jump[127] = errorer("indefinite length bytes/strings are not supported");
for (let i = 128; i <= 151; i++) jump[i] = decodeArrayCompact;
jump[152] = decodeArray8;
jump[153] = decodeArray16;
jump[154] = decodeArray32;
jump[155] = decodeArray64;
jump[156] = invalidMinor;
jump[157] = invalidMinor;
jump[158] = invalidMinor;
jump[159] = decodeArrayIndefinite;
for (let i = 160; i <= 183; i++) jump[i] = decodeMapCompact;
jump[184] = decodeMap8;
jump[185] = decodeMap16;
jump[186] = decodeMap32;
jump[187] = decodeMap64;
jump[188] = invalidMinor;
jump[189] = invalidMinor;
jump[190] = invalidMinor;
jump[191] = decodeMapIndefinite;
for (let i = 192; i <= 215; i++) jump[i] = decodeTagCompact;
jump[216] = decodeTag8;
jump[217] = decodeTag16;
jump[218] = decodeTag32;
jump[219] = decodeTag64;
jump[220] = invalidMinor;
jump[221] = invalidMinor;
jump[222] = invalidMinor;
jump[223] = invalidMinor;
for (let i = 224; i <= 243; i++) jump[i] = errorer("simple values are not supported");
jump[244] = invalidMinor;
jump[245] = invalidMinor;
jump[246] = invalidMinor;
jump[247] = decodeUndefined;
jump[248] = errorer("simple values are not supported");
jump[249] = decodeFloat16;
jump[250] = decodeFloat32;
jump[251] = decodeFloat64;
jump[252] = invalidMinor;
jump[253] = invalidMinor;
jump[254] = invalidMinor;
jump[255] = decodeBreak;
var quick = [];
for (let i = 0; i < 24; i++) quick[i] = new Token(Type.uint, i, 1);
for (let i = -1; i >= -24; i--) quick[31 - i] = new Token(Type.negint, i, 1);
quick[64] = new Token(Type.bytes, /* @__PURE__ */ new Uint8Array(0), 1);
quick[96] = new Token(Type.string, "", 1);
quick[128] = new Token(Type.array, 0, 1);
quick[160] = new Token(Type.map, 0, 1);
quick[244] = new Token(Type.false, false, 1);
quick[245] = new Token(Type.true, true, 1);
quick[246] = new Token(Type.null, null, 1);
function quickEncodeToken(token) {
	switch (token.type) {
		case Type.false: return fromArray([244]);
		case Type.true: return fromArray([245]);
		case Type.null: return fromArray([246]);
		case Type.bytes:
			if (!token.value.length) return fromArray([64]);
			return;
		case Type.string:
			if (token.value === "") return fromArray([96]);
			return;
		case Type.array:
			if (token.value === 0) return fromArray([128]);
			return;
		case Type.map:
			if (token.value === 0) return fromArray([160]);
			return;
		case Type.uint:
			if (token.value < 24) return fromArray([Number(token.value)]);
			return;
		case Type.negint: if (token.value >= -24) return fromArray([31 - Number(token.value)]);
	}
}
// node_modules/.pnpm/cborg@1.10.2/node_modules/cborg/esm/lib/encode.js
var defaultEncodeOptions$1 = {
	float64: false,
	mapSorter,
	quickEncodeToken
};
function makeCborEncoders() {
	const encoders = [];
	encoders[Type.uint.major] = encodeUint;
	encoders[Type.negint.major] = encodeNegint;
	encoders[Type.bytes.major] = encodeBytes;
	encoders[Type.string.major] = encodeString;
	encoders[Type.array.major] = encodeArray;
	encoders[Type.map.major] = encodeMap;
	encoders[Type.tag.major] = encodeTag;
	encoders[Type.float.major] = encodeFloat;
	return encoders;
}
var cborEncoders$1 = makeCborEncoders();
var buf = new Bl();
var Ref = class Ref {
	constructor(obj, parent) {
		this.obj = obj;
		this.parent = parent;
	}
	includes(obj) {
		let p = this;
		do
			if (p.obj === obj) return true;
		while (p = p.parent);
		return false;
	}
	static createCheck(stack, obj) {
		if (stack && stack.includes(obj)) throw new Error(`${encodeErrPrefix} object contains circular references`);
		return new Ref(obj, stack);
	}
};
var simpleTokens = {
	null: new Token(Type.null, null),
	undefined: new Token(Type.undefined, void 0),
	true: new Token(Type.true, true),
	false: new Token(Type.false, false),
	emptyArray: new Token(Type.array, 0),
	emptyMap: new Token(Type.map, 0)
};
var typeEncoders = {
	number(obj, _typ, _options, _refStack) {
		if (!Number.isInteger(obj) || !Number.isSafeInteger(obj)) return new Token(Type.float, obj);
		else if (obj >= 0) return new Token(Type.uint, obj);
		else return new Token(Type.negint, obj);
	},
	bigint(obj, _typ, _options, _refStack) {
		if (obj >= BigInt(0)) return new Token(Type.uint, obj);
		else return new Token(Type.negint, obj);
	},
	Uint8Array(obj, _typ, _options, _refStack) {
		return new Token(Type.bytes, obj);
	},
	string(obj, _typ, _options, _refStack) {
		return new Token(Type.string, obj);
	},
	boolean(obj, _typ, _options, _refStack) {
		return obj ? simpleTokens.true : simpleTokens.false;
	},
	null(_obj, _typ, _options, _refStack) {
		return simpleTokens.null;
	},
	undefined(_obj, _typ, _options, _refStack) {
		return simpleTokens.undefined;
	},
	ArrayBuffer(obj, _typ, _options, _refStack) {
		return new Token(Type.bytes, new Uint8Array(obj));
	},
	DataView(obj, _typ, _options, _refStack) {
		return new Token(Type.bytes, new Uint8Array(obj.buffer, obj.byteOffset, obj.byteLength));
	},
	Array(obj, _typ, options, refStack) {
		if (!obj.length) {
			if (options.addBreakTokens === true) return [simpleTokens.emptyArray, new Token(Type.break)];
			return simpleTokens.emptyArray;
		}
		refStack = Ref.createCheck(refStack, obj);
		const entries = [];
		let i = 0;
		for (const e of obj) entries[i++] = objectToTokens(e, options, refStack);
		if (options.addBreakTokens) return [
			new Token(Type.array, obj.length),
			entries,
			new Token(Type.break)
		];
		return [new Token(Type.array, obj.length), entries];
	},
	Object(obj, typ, options, refStack) {
		const isMap = typ !== "Object";
		const keys = isMap ? obj.keys() : Object.keys(obj);
		const length = isMap ? obj.size : keys.length;
		if (!length) {
			if (options.addBreakTokens === true) return [simpleTokens.emptyMap, new Token(Type.break)];
			return simpleTokens.emptyMap;
		}
		refStack = Ref.createCheck(refStack, obj);
		const entries = [];
		let i = 0;
		for (const key of keys) entries[i++] = [objectToTokens(key, options, refStack), objectToTokens(isMap ? obj.get(key) : obj[key], options, refStack)];
		sortMapEntries(entries, options);
		if (options.addBreakTokens) return [
			new Token(Type.map, length),
			entries,
			new Token(Type.break)
		];
		return [new Token(Type.map, length), entries];
	}
};
typeEncoders.Map = typeEncoders.Object;
typeEncoders.Buffer = typeEncoders.Uint8Array;
for (const typ of "Uint8Clamped Uint16 Uint32 Int8 Int16 Int32 BigUint64 BigInt64 Float32 Float64".split(" ")) typeEncoders[`${typ}Array`] = typeEncoders.DataView;
function objectToTokens(obj, options = {}, refStack) {
	const typ = is(obj);
	const customTypeEncoder = options && options.typeEncoders && options.typeEncoders[typ] || typeEncoders[typ];
	if (typeof customTypeEncoder === "function") {
		const tokens = customTypeEncoder(obj, typ, options, refStack);
		if (tokens != null) return tokens;
	}
	const typeEncoder = typeEncoders[typ];
	if (!typeEncoder) throw new Error(`${encodeErrPrefix} unsupported type: ${typ}`);
	return typeEncoder(obj, typ, options, refStack);
}
function sortMapEntries(entries, options) {
	if (options.mapSorter) entries.sort(options.mapSorter);
}
function mapSorter(e1, e2) {
	const keyToken1 = Array.isArray(e1[0]) ? e1[0][0] : e1[0];
	const keyToken2 = Array.isArray(e2[0]) ? e2[0][0] : e2[0];
	if (keyToken1.type !== keyToken2.type) return keyToken1.type.compare(keyToken2.type);
	const tcmp = cborEncoders$1[keyToken1.type.major].compareTokens(keyToken1, keyToken2);
	if (tcmp === 0) console.warn("WARNING: complex key types used, CBOR key sorting guarantees are gone");
	return tcmp;
}
function tokensToEncoded(buf, tokens, encoders, options) {
	if (Array.isArray(tokens)) for (const token of tokens) tokensToEncoded(buf, token, encoders, options);
	else encoders[tokens.type.major](buf, tokens, options);
}
function encodeCustom(data, encoders, options) {
	const tokens = objectToTokens(data, options);
	if (!Array.isArray(tokens) && options.quickEncodeToken) {
		const quickBytes = options.quickEncodeToken(tokens);
		if (quickBytes) return quickBytes;
		const encoder = encoders[tokens.type.major];
		if (encoder.encodedSize) {
			const buf = new Bl(encoder.encodedSize(tokens, options));
			encoder(buf, tokens, options);
			if (buf.chunks.length !== 1) throw new Error(`Unexpected error: pre-calculated length for ${tokens} was wrong`);
			return asU8A(buf.chunks[0]);
		}
	}
	buf.reset();
	tokensToEncoded(buf, tokens, encoders, options);
	return buf.toBytes(true);
}
function encode(data, options) {
	options = Object.assign({}, defaultEncodeOptions$1, options);
	return encodeCustom(data, cborEncoders$1, options);
}
// node_modules/.pnpm/cborg@1.10.2/node_modules/cborg/esm/lib/length.js
var cborEncoders = makeCborEncoders();
var defaultEncodeOptions = {
	float64: false,
	quickEncodeToken
};
function encodedLength(data, options) {
	options = Object.assign({}, defaultEncodeOptions, options);
	options.mapSorter = void 0;
	return tokensToLength(objectToTokens(data, options), cborEncoders, options);
}
function tokensToLength(tokens, encoders = cborEncoders, options = defaultEncodeOptions) {
	if (Array.isArray(tokens)) {
		let len = 0;
		for (const token of tokens) len += tokensToLength(token, encoders, options);
		return len;
	} else {
		const encoder = encoders[tokens.type.major];
		if (encoder.encodedSize === void 0 || typeof encoder.encodedSize !== "function") throw new Error(`Encoder for ${tokens.type.name} does not have an encodedSize()`);
		return encoder.encodedSize(tokens, options);
	}
}
var APPROVED_VERSIONS = ["b1", "b2"];
function isApprovedVersion(param) {
	return APPROVED_VERSIONS.includes(param);
}
// node_modules/.pnpm/wbn@0.0.10/node_modules/wbn/lib/encoder.js
var BundleBuilder = class {
	sectionLengths = [];
	sections = [];
	responses = [];
	currentResponsesOffset = 0;
	compatAdapter;
	constructor(formatVersion = "b2") {
		if (!isApprovedVersion(formatVersion)) throw new Error(`Invalid webbundle format version`);
		this.compatAdapter = this.createCompatAdapter(formatVersion);
	}
	createBundle() {
		this.compatAdapter.onCreateBundle();
		this.addSection("index", this.fixupIndex());
		this.addSection("responses", this.responses);
		const wbn = encode(this.createTopLevel());
		const view = new DataView(wbn.buffer, wbn.byteOffset + wbn.length - 8);
		view.setUint32(0, Math.floor(wbn.length / 4294967296));
		view.setUint32(4, wbn.length & 0xffffffff);
		return wbn;
	}
	addExchange(url, status, headers, payload) {
		validateExchangeURL(url);
		if (typeof payload === "string") payload = byteString(payload);
		this.addIndexEntry(url, this.addResponse(new HeaderMap(status, headers), payload));
		return this;
	}
	setPrimaryURL(url) {
		return this.compatAdapter.setPrimaryURL(url);
	}
	setManifestURL(url) {
		return this.compatAdapter.setManifestURL(url);
	}
	addSection(name, content) {
		if (this.sectionLengths.some((s) => s.name === name)) throw new Error("Duplicated section: " + name);
		let length = encodedLength(content);
		this.sectionLengths.push({
			name,
			length
		});
		this.sections.push(content);
	}
	addResponse(headerMap, payload) {
		if (payload.length > 0 && !headerMap.has("content-type")) throw new Error("Non-empty exchange must have Content-Type header");
		const response = [headerMap.toCBOR(), payload];
		this.responses.push(response);
		return encodedLength(response);
	}
	addIndexEntry(url, responseLength) {
		this.compatAdapter.setIndexEntry(url, responseLength);
		this.currentResponsesOffset += responseLength;
	}
	fixupIndex() {
		const responsesHeaderSize = encodedLength(this.responses.length);
		return this.compatAdapter.updateIndexValues(responsesHeaderSize);
	}
	createTopLevel() {
		return this.compatAdapter.createTopLevel();
	}
	get formatVersion() {
		return this.compatAdapter.formatVersion;
	}
	createCompatAdapter(formatVersion) {
		if (formatVersion === "b1") return new class {
			bundleBuilder;
			formatVersion = "b1";
			index = /* @__PURE__ */ new Map();
			primaryURL = null;
			constructor(bundleBuilder) {
				this.bundleBuilder = bundleBuilder;
			}
			onCreateBundle() {
				if (this.primaryURL === null) throw new Error("Primary URL is not set");
				if (!this.index.has(this.primaryURL)) throw new Error(`Exchange for primary URL (${this.primaryURL}) does not exist`);
			}
			setPrimaryURL(url) {
				if (this.primaryURL !== null) throw new Error("Primary URL is already set");
				validateExchangeURL(url);
				this.primaryURL = url;
				return this.bundleBuilder;
			}
			setManifestURL(url) {
				validateExchangeURL(url);
				this.bundleBuilder.addSection("manifest", url);
				return this.bundleBuilder;
			}
			setIndexEntry(url, responseLength) {
				this.index.set(url, [
					/* @__PURE__ */ new Uint8Array(0),
					this.bundleBuilder.currentResponsesOffset,
					responseLength
				]);
			}
			updateIndexValues(responsesHeaderSize) {
				for (const value of this.index.values()) value[1] += responsesHeaderSize;
				return this.index;
			}
			createTopLevel() {
				const sectionLengths = [];
				for (const s of this.bundleBuilder.sectionLengths) sectionLengths.push(s.name, s.length);
				return [
					byteString("🌐📦"),
					byteString(`${formatVersion}\0\0`),
					this.primaryURL,
					encode(sectionLengths),
					this.bundleBuilder.sections,
					/* @__PURE__ */ new Uint8Array(8)
				];
			}
		}(this);
		else return new class {
			bundleBuilder;
			formatVersion = "b2";
			index = /* @__PURE__ */ new Map();
			constructor(bundleBuilder) {
				this.bundleBuilder = bundleBuilder;
			}
			onCreateBundle() {}
			setPrimaryURL(url) {
				validateExchangeURL(url);
				this.bundleBuilder.addSection("primary", url);
				return this.bundleBuilder;
			}
			setManifestURL(url) {
				throw new Error("setManifestURL(): wrong format version");
			}
			setIndexEntry(url, responseLength) {
				this.index.set(url, [this.bundleBuilder.currentResponsesOffset, responseLength]);
			}
			updateIndexValues(responsesHeaderSize) {
				for (const value of this.index.values()) value[0] += responsesHeaderSize;
				return this.index;
			}
			createTopLevel() {
				const sectionLengths = [];
				for (const s of this.bundleBuilder.sectionLengths) sectionLengths.push(s.name, s.length);
				return [
					byteString("🌐📦"),
					byteString(`${formatVersion}\0\0`),
					encode(sectionLengths),
					this.bundleBuilder.sections,
					/* @__PURE__ */ new Uint8Array(8)
				];
			}
		}(this);
	}
};
var HeaderMap = class extends Map {
	constructor(status, headers) {
		super();
		if (status < 100 || status > 999) throw new Error("Invalid status code");
		this.set(":status", status.toString());
		for (const key of Object.keys(headers)) this.set(key.toLowerCase(), headers[key]);
	}
	toCBOR() {
		const m = /* @__PURE__ */ new Map();
		for (const [key, value] of this.entries()) m.set(byteString(key), byteString(value));
		return encode(m);
	}
};
function validateExchangeURL(urlString) {
	const url = new URL(urlString, "https://webbundle.example/");
	if (url.username !== "" || url.password !== "") throw new Error("Exchange URL must not have credentials: " + urlString);
	if (url.hash !== "") throw new Error("Exchange URL must not have a hash: " + urlString);
}
function byteString(s) {
	return new TextEncoder().encode(s);
}
// src/lib/swbn/sha256.ts
var K = Uint32Array.from([
	0x428a2f98,
	0x71374491,
	0xb5c0fbcf,
	0xe9b5dba5,
	961987163,
	0x59f111f1,
	0x923f82a4,
	0xab1c5ed5,
	0xd807aa98,
	310598401,
	607225278,
	0x550c7dc3,
	0x72be5d74,
	0x80deb1fe,
	0x9bdc06a7,
	0xc19bf174,
	0xe49b69c1,
	0xefbe4786,
	0xfc19dc6,
	604807628,
	770255983,
	0x4a7484aa,
	0x5cb0a9dc,
	0x76f988da,
	0x983e5152,
	0xa831c66d,
	0xb00327c8,
	0xbf597fc7,
	0xc6e00bf3,
	0xd5a79147,
	0x6ca6351,
	338241895,
	666307205,
	773529912,
	0x4d2c6dfc,
	0x53380d13,
	0x650a7354,
	0x766a0abb,
	0x81c2c92e,
	0x92722c85,
	0xa2bfe8a1,
	0xa81a664b,
	0xc24b8b70,
	0xc76c51a3,
	0xd192e819,
	0xd6990624,
	0xf40e3585,
	275423344,
	430227734,
	506948616,
	659060556,
	883997877,
	958139571,
	0x4ed8aa4a,
	0x5b9cca4f,
	0x682e6ff3,
	0x748f82ee,
	0x78a5636f,
	0x84c87814,
	0x8cc70208,
	0x90befffa,
	0xa4506ceb,
	0xbef9a3f7,
	0xc67178f2
]);
var W = /* @__PURE__ */ new Uint32Array(64);
function block(h, view, at) {
	for (let i = 0; i < 16; i++) W[i] = view.getUint32(at + i * 4);
	for (let i = 16; i < 64; i++) {
		const a = W[i - 15];
		const b = W[i - 2];
		const s0 = (a >>> 7 | a << 25) ^ (a >>> 18 | a << 14) ^ a >>> 3;
		const s1 = (b >>> 17 | b << 15) ^ (b >>> 19 | b << 13) ^ b >>> 10;
		W[i] = W[i - 16] + s0 + W[i - 7] + s1 | 0;
	}
	let [a, b, c, d, e, f, g, hh] = h;
	for (let i = 0; i < 64; i++) {
		const S1 = (e >>> 6 | e << 26) ^ (e >>> 11 | e << 21) ^ (e >>> 25 | e << 7);
		const t1 = hh + S1 + (e & f ^ ~e & g) + K[i] + W[i] | 0;
		const t2 = ((a >>> 2 | a << 30) ^ (a >>> 13 | a << 19) ^ (a >>> 22 | a << 10)) + (a & b ^ a & c ^ b & c) | 0;
		hh = g;
		g = f;
		f = e;
		e = d + t1 | 0;
		d = c;
		c = b;
		b = a;
		a = t1 + t2 | 0;
	}
	h[0] += a;
	h[1] += b;
	h[2] += c;
	h[3] += d;
	h[4] += e;
	h[5] += f;
	h[6] += g;
	h[7] += hh;
}
function sha256Sync(data) {
	const h = Uint32Array.from([
		0x6a09e667,
		0xbb67ae85,
		0x3c6ef372,
		0xa54ff53a,
		0x510e527f,
		0x9b05688c,
		528734635,
		0x5be0cd19
	]);
	const whole = data.length - data.length % 64;
	const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
	for (let at = 0; at < whole; at += 64) block(h, view, at);
	const tail = new Uint8Array(data.length % 64 < 56 ? 64 : 128);
	tail.set(data.subarray(whole));
	tail[data.length % 64] = 128;
	const tv = new DataView(tail.buffer);
	tv.setUint32(tail.length - 8, Math.floor(data.length / 536870912));
	tv.setUint32(tail.length - 4, data.length * 8 >>> 0);
	for (let at = 0; at < tail.length; at += 64) block(h, tv, at);
	const out = /* @__PURE__ */ new Uint8Array(32);
	const ov = new DataView(out.buffer);
	for (let i = 0; i < 8; i++) ov.setUint32(i * 4, h[i]);
	return out;
}
// src/lib/swbn/chunks.ts
/** Chunks of a big file: 1 MiB each. */
var CHUNK_SIZE = 1048576;
/** Where a file's chunk table sits in the bundle: this, then the file's path. */
var CHUNKS_PREFIX = "/__appos/chunks";
/** The chunk table of `body`: SHA-256 of each CHUNK_SIZE piece, back to back. */
function chunkTable(body) {
	const count = Math.ceil(body.length / CHUNK_SIZE);
	const out = new Uint8Array(count * 32);
	for (let i = 0; i < count; i++) out.set(sha256Sync(body.subarray(i * CHUNK_SIZE, (i + 1) * CHUNK_SIZE)), i * 32);
	return out;
}
// src/lib/pack.ts
var MIME = {
	".html": "text/html; charset=utf-8",
	".htm": "text/html; charset=utf-8",
	".js": "text/javascript; charset=utf-8",
	".mjs": "text/javascript; charset=utf-8",
	".css": "text/css; charset=utf-8",
	".json": "application/json",
	".map": "application/json",
	".svg": "image/svg+xml",
	".png": "image/png",
	".jpg": "image/jpeg",
	".jpeg": "image/jpeg",
	".gif": "image/gif",
	".webp": "image/webp",
	".avif": "image/avif",
	".ico": "image/x-icon",
	".wasm": "application/wasm",
	".woff": "font/woff",
	".woff2": "font/woff2",
	".ttf": "font/ttf",
	".otf": "font/otf",
	".mp3": "audio/mpeg",
	".mp4": "video/mp4",
	".webm": "video/webm",
	".txt": "text/plain; charset=utf-8",
	".md": "text/markdown; charset=utf-8",
	".xml": "application/xml",
	".webmanifest": "application/manifest+json",
	".rsc": "text/x-component"
};
function mimeFor(path) {
	const dot = path.lastIndexOf(".");
	return MIME[dot > path.lastIndexOf("/") ? path.slice(dot).toLowerCase() : ""] ?? "application/octet-stream";
}
/**
* Normalizes a file path to "/a/b.js". Rejects empty paths, `..`, and
* paths reserved by the sandbox.
*/
function normalizePath(input) {
	const parts = input.replace(/\\/g, "/").split("/").filter((p) => p && p !== ".");
	if (parts.length === 0) throw new Error(`Invalid path: "${input}"`);
	if (parts.some((p) => p === "..")) throw new Error(`Path may not contain "..": ${input}`);
	const path = "/" + parts.join("/");
	if (path.startsWith("/__appos/") || path === "/__appos") throw new Error("Paths under /__appos/ are reserved");
	return path;
}
/**
* TypeScript declarations and their maps, which a library build (aui-build)
* writes beside its JavaScript. An app has no use for them, so a pack skips them.
*/
var DECLARATION = /\.d\.[cm]?ts(\.map)?$/;
/**
* Builds a .wbn. `/index.html` is also served at `/`, the primary URL, and
* `/a/index.html` at `/a`. Declaration files (.d.ts, .d.ts.map) stay out.
* A file of CHUNK_CUTOFF bytes or more gets its chunk table beside it, under
* /__appos/chunks/ (swbn/range.ts), so it can stream from a static host.
* Files are stored as they are, uncompressed, so any of them can be read
* from the middle.
*/
function packFiles(files) {
	const sorted = files.map((f) => ({
		...f,
		path: normalizePath(f.path)
	})).filter((f) => !DECLARATION.test(f.path)).sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
	if (!sorted.find((f) => f.path === "/index.html")) throw new Error("An app needs an index.html at its root");
	const builder = new BundleBuilder("b2");
	for (const file of sorted) {
		const headers = { "content-type": mimeFor(file.path) };
		builder.addExchange(file.path, 200, headers, file.body);
		const body = typeof file.body === "string" ? new TextEncoder().encode(file.body) : file.body;
		if (body.length >= 4194304) builder.addExchange(CHUNKS_PREFIX + file.path, 200, { "content-type": "application/octet-stream" }, chunkTable(body));
		if (file.path.endsWith("/index.html")) {
			const dir = file.path.slice(0, -10);
			const alias = dir === "/" ? "/" : dir.slice(0, -1);
			if (!sorted.some((f) => f.path === alias)) builder.addExchange(alias, 200, headers, file.body);
		}
	}
	builder.setPrimaryURL("/");
	return builder.createBundle();
}
// apps/mint/cli/mint.ts
var HOST = process.env.MINT_HOST || "https://appos.assistant-ui.workers.dev";
var USAGE = `usage:
  mint login                         sign in to appOS
  mint store [<name>]                your store; with a name, make it
  mint deploy [<dir|file>] [--app <name>] [--note "<text>"] [--store <name>]
                                     deploy a build (.wbn/.swbn, dist/app.wbn, or a built folder)
  mint apps                          your apps and their production builds
  mint deploys <app>                 an app's deploys, newest first
  mint promote <app> <deploy id>     put a deploy in production (an older one is a rollback)
  mint rollback <app>                production goes back to the build before
add --json for the cloud's answer as it is`;
function die(message, code = 1) {
	process.stderr.write(`${message}\n`);
	process.exit(code);
}
var say = (line) => process.stdout.write(`${line}\n`);
function parse(argv) {
	const flags = {};
	const args = [];
	for (let i = 0; i < argv.length; i++) {
		const a = argv[i];
		if (a === "--json") flags.json = true;
		else if (a.startsWith("--")) {
			const v = argv[i + 1];
			if (v === void 0 || v.startsWith("--")) die(`${a} needs a value.\n${USAGE}`);
			flags[a.slice(2)] = v;
			i++;
		} else args.push(a);
	}
	return {
		flags,
		args
	};
}
async function token() {
	if (process.env.MINT_TOKEN) return process.env.MINT_TOKEN;
	try {
		return await deviceToken(HOST);
	} catch (e) {
		if (e instanceof SignedOut) die(`Not signed in to appOS. Run: mint login`);
		throw e;
	}
}
async function cloud(path, init) {
	const headers = new Headers(init.headers);
	headers.set("authorization", `Bearer ${await token()}`);
	const res = await fetch(`${HOST}/api/cloud/cli/mint/${path}`, {
		...init,
		headers
	});
	const body = await res.json().catch(() => null);
	if (!res.ok) die(body?.message ?? `appOS answered ${res.status}.`);
	return body;
}
var call = (op, input = {}) => cloud("call", {
	method: "POST",
	headers: { "content-type": "application/json" },
	body: JSON.stringify({
		op,
		input
	})
});
/** Every file under `dir`, as packFiles takes them. */
function filesIn(dir) {
	const out = [];
	const walk = (d) => {
		for (const name of readdirSync(d)) {
			if (name === "node_modules" || name === ".git") continue;
			const p = join(d, name);
			if (statSync(p).isDirectory()) walk(p);
			else out.push({
				path: `/${relative(dir, p).split("\\").join("/")}`,
				body: readFileSync(p)
			});
		}
	};
	walk(dir);
	return out;
}
/** The build to deploy, and the name it suggests for the app. */
function buildAt(target) {
	const path = resolve(target);
	if (!existsSync(path)) die(`${target} isn't there.`);
	if (statSync(path).isFile()) return {
		bytes: readFileSync(path),
		from: path,
		folder: resolve(path, "..")
	};
	for (const packed of ["dist/app.wbn", "app.wbn"]) if (existsSync(join(path, packed))) return {
		bytes: readFileSync(join(path, packed)),
		from: join(path, packed),
		folder: path
	};
	for (const dir of [join(path, "dist"), path]) if (existsSync(join(dir, "index.html"))) return {
		bytes: packFiles(filesIn(dir)),
		from: `${dir} (packed here)`,
		folder: path
	};
	return die(`${target} has no build: no .wbn, no dist/app.wbn, and no index.html in it or its dist/. Build your app first.`);
}
/** A name for the app from its folder: package.json's name, else the folder's, made a Mint name. */
function appName(folder) {
	let name = basename(folder);
	for (const dir of [folder, resolve(folder, "..")]) try {
		const pkg = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
		if (typeof pkg.name === "string") {
			name = pkg.name;
			break;
		}
	} catch {}
	return name.replace(/^@[^/]+\//, "").toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/^[^a-z]+|-+$/g, "").slice(0, 32) || void 0;
}
var built = (d) => `${d.version} (${d.build})`;
async function main() {
	const [command, ...rest] = process.argv.slice(2);
	const { flags, args } = parse(rest);
	const out = (answer, lines) => flags.json ? say(JSON.stringify(answer, null, 2)) : lines();
	switch (command) {
		case "login":
			await signIn(HOST, say);
			return;
		case "store": {
			const answer = args[0] ? await call("create-store", { store: args[0] }) : await call("store");
			return out(answer, () => say(answer.store ? `Your store: ${answer.store.slug}. Its catalog: ${answer.store.catalog}` : "You have no store yet: mint store <name>, or mint deploy --store <name>."));
		}
		case "deploy": {
			const { bytes, from, folder } = buildAt(args[0] ?? ".");
			const app = typeof flags.app === "string" ? flags.app : appName(folder);
			if (!app) die("Name the app: mint deploy --app <name>.");
			const q = new URLSearchParams({ app });
			if (typeof flags.note === "string") q.set("note", flags.note);
			if (typeof flags.store === "string") q.set("store", flags.store);
			const answer = await cloud(`deploy?${q}`, {
				method: "POST",
				headers: { "content-type": "application/octet-stream" },
				body: bytes
			});
			const d = answer.deployment;
			return out(answer, () => {
				say(`Deployed ${app} ${built(d)} from ${from}: ${d.id}`);
				say(`Open it in appOS: ${d.links.open}`);
				if (answer.replacedDid) say(`Its manifest named ${answer.replacedDid}; Mint signs it as ${answer.did}.`);
				say(`Put it in production: mint promote ${app} ${d.id}`);
			});
		}
		case "apps": {
			const answer = await call("apps");
			return out(answer, () => {
				if (!answer.apps.length) say("No apps yet: mint deploy <your build>.");
				for (const a of answer.apps) say(`${a.slug}  ${a.name}  ${a.production ? `production ${built(a.production)}` : "not in production"}  ${a.deployments} deploys`);
			});
		}
		case "deploys": {
			if (!args[0]) die(USAGE);
			const answer = await call("app", { app: args[0] });
			const production = answer.app.production?.id;
			return out(answer, () => {
				for (const d of answer.deployments) {
					say(`${d.id}  ${built(d)}${d.id === production ? "  production" : ""}  ${new Date(d.created).toISOString()}${d.note ? `  ${d.note}` : ""}`);
					say(`  ${d.links.open}`);
				}
			});
		}
		case "promote":
		case "rollback": {
			if (!args[0] || command === "promote" && !args[1]) die(USAGE);
			const answer = command === "promote" ? await call("promote", {
				app: args[0],
				deployment: args[1]
			}) : await call("rollback", { app: args[0] });
			const p = answer.production;
			return out(answer, () => say(answer.unchanged ? `${args[0]} runs ${built(p)} in production already.` : `${args[0]} production: ${built(p)}${answer.rollbackOf ? ` (a rollback: the contents of ${answer.rollbackOf}, signed again as build ${p.build})` : ""}. Installed copies take it on their next update check.`));
		}
		default: die(USAGE, command ? 1 : 0);
	}
}
await main();
export {};
