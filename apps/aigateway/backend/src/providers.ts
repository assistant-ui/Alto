// The providers AI Gateway holds keys for: each one's name, its keys' shape, and the model a call gets when it names
// none of this provider's. The page imports this too, so it imports nothing.
export const PROVIDERS = {
  anthropic: { name: "Anthropic", placeholder: "sk-ant-…", shape: /^sk-ant-[A-Za-z0-9_-]{16,300}$/, model: "claude-haiku-5-5" },
  openai: { name: "OpenAI", placeholder: "sk-…", shape: /^sk-[A-Za-z0-9_-]{16,300}$/, model: "gpt-5-mini" },
  google: { name: "Google", placeholder: "AIza…", shape: /^AIza[A-Za-z0-9_-]{20,200}$/, model: "gemini-2.5-flash" },
} as const;
export type Provider = keyof typeof PROVIDERS;
