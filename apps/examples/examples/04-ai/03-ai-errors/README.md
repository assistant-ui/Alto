# Failing an AI call

A host's `AiService` fails a call by throwing `new AiError(code, message)`. The app's call rejects with that `code` and `message`, so it can say something useful: wait and retry on `rate-limited`, explain on `unavailable`.

- The codes are a fixed list (`AiErrorCode`): `rate-limited`, `unavailable`, `denied`, `over-limit`, `bad-request`, `too-large`, `provider`, `not-configured`. An error without a string `code` reaches the app as `provider`.
- Services can change while the app runs: pick a failure above and ask again, no reload.
- The app is [a copy of the one from "AI in an app"](app/main.tsx), unchanged.
