# appOS Relay (unused)

The DID-Bound Code Relay (DBCR), `https://<label>.relay.auiusercontent.com`: how apps once signed in to a provider.
Nothing reaches it now. Sign-in is host-only: every host implements `/dbcr/<app DID>/start` and `/callback` itself,
and appOS's shell takes the tab only to the open file's own host (the spec's "Sign in to a provider"). The SDK's
`appos.relay` and `appos.signInRedirect` and the CLI's `appos relay` are gone.

The worker (`worker.ts`) stays deployed until it is deleted; don't build on it.
