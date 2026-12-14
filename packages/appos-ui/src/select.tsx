import * as React from "react"
import { cva } from "class-variance-authority"
import { cn } from "./cn"

// The field of assistant-cloud's Select (apps/web/components/ui/select.tsx): a faint fill, the input's border and a
// muted chevron. Under a phone's width the text is 16px, as an Input's, so iOS doesn't zoom the page into it.
const selectVariants = cva(
  "min-w-0 cursor-pointer truncate rounded-control border border-input bg-foreground/[0.05] text-foreground transition-colors outline-none hover:bg-foreground/[0.08] open:bg-foreground/[0.08] focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20",
  {
    variants: {
      size: {
        default: "h-8 pr-8 pl-2.5 text-base md:text-13",
        sm: "h-7 pr-6 pl-2 text-xs",
      },
    },
    defaultVariants: { size: "default" },
  }
)

/**
 * A select: the platform's own <select> with plain <option>s, so the keyboard, a screen reader and a phone's picker
 * work as they always do. A browser with customizable select (appearance: base-select) also draws its list, as this
 * package's menus are drawn; the others open their own (styles.css, [data-slot=select]). `size` is the field's, sm
 * for a dense panel; the HTML attribute of that name (a list box rows tall) isn't offered.
 */
function Select({
  className,
  size = "default",
  ...props
}: Omit<React.ComponentProps<"select">, "size"> & { size?: "default" | "sm" }) {
  return <select data-slot="select" data-size={size} className={cn(selectVariants({ size }), className)} {...props} />
}

export { Select }
