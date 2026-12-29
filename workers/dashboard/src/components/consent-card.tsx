import type { ReactNode } from "react";

// A page that asks for one yes, with no shell around it: the consent page for agents (pages/authorize.tsx) and an admin's
// (pages/admin-share.tsx).

export const consentWarning = "consent-warning m-0 py-2.5 px-3 border border-danger rounded-sm text-danger text-ui";

export const consentPath = "consent-path font-mono text-caption";

export const consentSecondary = "consent-secondary border border-border bg-background text-foreground hover:bg-subtle";

export const consentActions = "consent-actions flex justify-end gap-2 [&_button]:h-9 [&_button]:min-w-24 [&_button]:rounded-sm max-sm:[&_button]:flex-1";

export const consentNote = "consent-note m-0 text-muted-foreground text-ui";

/** A list of what is asked: each line a word and what it is. */
export const consentFacts =
  "consent-facts list-none m-0 p-0 grid gap-0 border-t border-t-border [&_li]:grid [&_li]:grid-cols-[88px_1fr] [&_li]:gap-3 [&_li]:py-2.5 [&_li]:px-0 [&_li]:border-b [&_li]:border-b-border [&_li]:text-ui [&_li>span:first-child]:text-muted-foreground [&_li>span:last-child]:min-w-0 [&_li>span:last-child]:wrap-anywhere";

export function ConsentCard({ children }: { children: ReactNode }) {
  return (
    <div className="consent fixed inset-0 overflow-y-auto bg-subtle grid [place-items:start_center] pt-[max(48px,var(--safe-top))] px-4 pb-[max(32px,var(--safe-bottom))] max-sm:pt-[max(16px,var(--safe-top))]">
      <main className="consent-card w-full max-w-120 grid gap-4 p-7 border border-border rounded-md bg-background [&_h1]:m-0 [&_h1]:text-[length:20px] [&_h1]:leading-[1.3] [&_h1]:font-book [&_h1]:wrap-anywhere max-sm:p-5" aria-live="polite">
        <div className="consent-brand font-book tracking-[-0.01em] text-muted-foreground">Alto</div>
        {children}
      </main>
    </div>
  );
}
