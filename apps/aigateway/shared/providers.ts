// The providers AI Gateway holds keys for: each one's name, its keys' shape, and the model a call gets when it names
// none of this provider's. The page imports this too, so it imports nothing.
export const PROVIDERS = {
  anthropic: { name: "Anthropic", placeholder: "sk-ant-…", shape: /^sk-ant-[A-Za-z0-9_-]{16,300}$/, model: "claude-haiku-5-5" },
  openai: { name: "OpenAI", placeholder: "sk-…", shape: /^sk-[A-Za-z0-9_-]{16,300}$/, model: "gpt-6-luna" },
  // AI Studio makes "AQ." (authorization) keys; older ones are "AIza".
  google: { name: "Google", placeholder: "AQ.… or AIza…", shape: /^(AIza|AQ\.)[A-Za-z0-9_-]{20,200}$/, model: "gemini-3.5-flash-lite" },
} as const;
export type Provider = keyof typeof PROVIDERS;
/** The provider that takes a call whose own has no key: the first above that has one. */
export const standIn = (saved: ReadonlySet<Provider>) => (Object.keys(PROVIDERS) as Provider[]).find((p) => saved.has(p));
