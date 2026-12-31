// An app's server secrets as its publisher uploads them (workers/cloud/apps/deployment/secrets.ts), checked against its DID document.
export { MAX_UPLOAD_BYTES, SecretsError, verifySecrets } from "../apps/deployment/secrets";

// DBAT (DID-Bound App Tokens; the spec's Section 4): a host's broker, its record and keys, and the checks on an app's
// own calls to its backend, as Alto cloud runs them. The host signs tokens with a key of its own (never its app-token
// key), keeps a record per person over its SQLite (DbatRecord on DBAT_TABLES), serves dbatRoute, puts the broker cookie
// next to its sign-in on its own pages (syncBrokerCookie, endBrokerCookie), and checks an app's token at
// /api/cloud/app/v1 (verifyDbatToken, the request's Origin against the token's, CORS for the web shims' origins).
export {
  DBAT_TABLES,
  DBAT_TOKEN_S,
  DBAT_TOKEN_TYPE,
  DbatRecord,
  checkingSessions,
  closeBroker,
  mintFor,
  openBroker,
  parseRefreshCookie,
  verifyDbatToken,
  type DbatClaims,
  type DbatSql,
  type DbatSessionStore,
  type DbatStoreLike,
  type MintResult,
  type Requester,
} from "../identity/auth/dbat-record";
export { cookieOf } from "../identity/auth/cookies";

// Host-owned sign-in (workers/cloud/identity/oauth/sign-in.ts; kit 23): the provider sends the code to https://<host>/dbcr/<DID>/callback,
// and the host redeems it and keeps the sign-in itself (keptSignIns; kit 75), as the cloud does. The file's runtime
// only asks the host for an access token (the platform call oauthToken); its __altoOAuth is gone.
export { keptSignIns, type KeptSignIns, type OldSignInRow, type SignInHost, type SignInRow } from "../identity/oauth/kept-sign-ins";
export {
  FLOW_COOKIE,
  OAUTH_FLOW_MS,
  backToShell,
  callbackPage,
  clientInput,
  dbcrRoute,
  errorCode as oauthErrorCode,
  fileRef as oauthFileRef,
  flowCookie,
  keepFlow,
  keptClient,
  networkRefusal,
  newNonce as oauthNonce,
  oauthDefinition,
  parseFileRef as parseOauthFileRef,
  redirectUriFor,
  shellReturn,
  startFlow,
  takeFlow,
  type Flow,
  type FlowStore,
  type KeptClient,
  type OAuthDefinition,
} from "../identity/oauth/sign-in";
