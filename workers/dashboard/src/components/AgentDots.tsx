/** The design system's AgentDots, the agent's mark: two 6px dots, a pair of eyes, in an icon's 16px box. They hold still: they are always in view. */
export function AgentDots() {
  return (
    <span className="agent-dots flex-none w-4 h-4 inline-flex items-center justify-center gap-1 [&>span]:w-1.5 [&>span]:h-1.5 [&>span]:rounded-[50%] [&>span]:bg-ink-subtle" aria-hidden>
      <span />
      <span />
    </span>
  );
}
