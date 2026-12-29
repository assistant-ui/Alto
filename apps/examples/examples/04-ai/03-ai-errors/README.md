# Handle an AI error

Help people decide whether to retry when an AI request fails. [The site](host/src/host.tsx) can replace the echo model with a service that throws `new AiError(code, message)`. The app catches a `CloudError` with the corresponding code.

## Try it

1. Choose **rate-limited** above the app and press **Ask**. Look for `rate-limited` and the suggested delay.
2. Choose **unavailable** and press **Ask** again. This time the service reports maintenance.
3. Choose **answer** and try again. The echo comes back without reloading the page. You don’t need a key.

Base your UI on the code. A real service might change its message. Save the person’s draft, explain what happened and let them decide when to retry. Repeating a paid call can cost money. [More about AI errors](#/ai-and-permissions).
