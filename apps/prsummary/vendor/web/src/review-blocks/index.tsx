import { useMemo } from "react";
import { checkReviewBlock, type ReviewBlockLang } from "../../../src/review-blocks";
import { ApiDiffBlock } from "./api-diff";
import { cn } from "../lib/utils";

/**
 * A ```nomos-api-diff block, drawn; one that doesn't check out shows as the code it is, with what's wrong under it, so
 * a typo never hides what nom wrote.
 */
export function ReviewBlockView({ lang, body, className }: { lang: ReviewBlockLang; body: string; className?: string }) {
  const checked = useMemo(() => checkReviewBlock(lang, body), [lang, body]);
  if (!checked.ok)
    return (
      <div className={cn("flex flex-col gap-1", className)} data-review-block-error={lang}>
        <pre className="max-h-72 overflow-auto rounded-lg bg-foreground/[0.06] px-3 py-2 font-mono text-[12.5px] leading-relaxed">
          <code>{body}</code>
        </pre>
        <p className="text-xs text-muted-foreground">Couldn't draw this API diff: {checked.error}</p>
      </div>
    );
  return <ApiDiffBlock diff={checked.value.value} className={className} />;
}
