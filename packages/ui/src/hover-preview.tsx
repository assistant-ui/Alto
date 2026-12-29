import * as React from "react"
import { Popover as PopoverPrimitive, Slot } from "radix-ui"
import { cn } from "./cn"
import { Popover, PopoverContent } from "./popover"

/**
 * A chip's hover preview (a pull request, an issue, a board item, a wiki page): the chip is the child, and `content` is
 * what it previews. It opens on hover with a mouse and on keyboard focus, after a short wait, and closes a little after
 * the pointer or focus leaves (the pointer can cross into the preview). On a touch screen the first tap previews and a
 * second follows the chip; with `pressShows` (a button whose preview says how its press went) any press does both; with `tapOpens` (a task's pill: Simon, Nov 25, a tap opens its thread at once) a tap follows
 * it and a long press previews. Escape or a click elsewhere closes it. Focus stays on the chip, which names the preview
 * as its description while it's open. `content` is drawn only while it's open, so whatever it fetches is asked on the
 * first hover. It moves as the popover does, and not at all for reduced motion. The popover itself mounts the first
 * time it opens, and stays after: a page of chips, or a pointer sweeping across them, draws none until one is used
 * (AUI-903, PF-105: a popover on every chip drew each chip twice).
 */

const OPEN_MS = 350
const CLOSE_MS = 150
/** How long a finger rests on a `tapOpens` chip before its preview opens. */
const LONG_PRESS_MS = 450

function HoverPreview({
  label,
  content,
  tapOpens = false,
  pressShows = false,
  className,
  children,
}: {
  /** The preview's name, for screen readers ("Pull request owner/repo#1"). */
  label: string
  content: React.ReactNode
  /** A tap follows the chip; a long press previews. */
  tapOpens?: boolean
  /** A press does what the chip does, and previews too. */
  pressShows?: boolean
  /** The preview's own. */
  className?: string
  /** The chip: one element that takes a ref (a link or a button), with its own onClick. */
  children: React.ReactElement
}) {
  const [open, setOpen] = React.useState(false)
  const [armed, setArmed] = React.useState(false)
  const arm = () => setArmed(true)
  const chip = React.useRef<HTMLElement>(null)
  const timer = React.useRef<ReturnType<typeof setTimeout>>(undefined)
  const press = React.useRef<ReturnType<typeof setTimeout>>(undefined)
  // The last press: a touch's, whether the preview was open then, and whether it was held long enough to preview.
  const pointer = React.useRef({ touch: false, wasOpen: false, held: false })
  const id = React.useId()
  React.useEffect(() => () => (clearTimeout(timer.current), clearTimeout(press.current)), [])
  // Opening mounts the popover (arm): a pointer that crosses the chip before the wait is up mounts nothing.
  const later = (next: boolean, ms: number) => {
    clearTimeout(timer.current)
    timer.current = setTimeout(() => (next && arm(), setOpen(next)), ms)
  }
  const show = () => {
    clearTimeout(timer.current)
    arm()
    setOpen(true)
  }
  const mouse = (e: React.PointerEvent) => e.pointerType === "mouse"
  return (
    <>
      <Slot.Root
        ref={chip}
        aria-describedby={open ? id : undefined}
        // A long press is the preview's, not the browser's link menu.
        style={tapOpens ? { WebkitTouchCallout: "none" } : undefined}
        onPointerEnter={(e) => mouse(e) && later(true, OPEN_MS)}
        onPointerLeave={(e) => mouse(e) && later(false, CLOSE_MS)}
        onPointerDown={(e) => {
          const touch = e.pointerType === "touch"
          pointer.current = { touch, wasOpen: open, held: false }
          clearTimeout(press.current)
          if (tapOpens && touch) press.current = setTimeout(() => ((pointer.current.held = true), show()), LONG_PRESS_MS)
        }}
        onPointerUp={() => clearTimeout(press.current)}
        // A press that became a scroll: no click follows, so the next click (Enter, say) isn't a tap.
        onPointerCancel={() => {
          clearTimeout(press.current)
          pointer.current = { touch: false, wasOpen: false, held: false }
        }}
        onContextMenu={(e) => tapOpens && pointer.current.touch && e.preventDefault()}
        // Keyboard focus only: a mouse click focuses the chip too, and hovering already opened it.
        onFocus={(e) => e.currentTarget.matches(":focus-visible") && later(true, OPEN_MS)}
        onBlur={() => later(false, CLOSE_MS)}
        // Before the chip's own onClick: a tap that only previews (or ends a long press) never reaches it.
        onClickCapture={(e) => {
          const { touch, wasOpen, held } = pointer.current
          pointer.current = { touch: false, wasOpen: false, held: false }
          if (pressShows) return show()
          const previews = touch && (tapOpens ? held : !wasOpen)
          if (!previews) return
          e.preventDefault()
          e.stopPropagation()
          show()
        }}
      >
        {children}
      </Slot.Root>
      {armed && (
        <Popover
          open={open}
          onOpenChange={(o) => {
            clearTimeout(timer.current)
            setOpen(o)
          }}
        >
          <PopoverPrimitive.Anchor virtualRef={chip} />
          <PopoverContent
            id={id}
            role="tooltip"
            aria-label={label}
            container={chip.current?.closest("dialog")}
            side="bottom"
            onOpenAutoFocus={(e) => e.preventDefault()}
            onCloseAutoFocus={(e) => e.preventDefault()}
            // A press that shows it doesn't put it away as one elsewhere does.
            onInteractOutside={(e) => pressShows && chip.current?.contains(e.target as Node) && e.preventDefault()}
            onPointerEnter={(e) => mouse(e) && clearTimeout(timer.current)}
            onPointerLeave={(e) => mouse(e) && later(false, CLOSE_MS)}
            // React carries a click through the portal to the chip's parents; it stays in the preview.
            onClick={(e) => e.stopPropagation()}
            className={cn("w-80 p-3 text-13/5", className)}
          >
            {content}
          </PopoverContent>
        </Popover>
      )}
    </>
  )
}

/** A preview's parts: a header line, the title, a muted meta line, a few lines of text, and still bars while it loads. */
function HoverPreviewHeader({ children }: { children: React.ReactNode }) {
  return <div className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">{children}</div>
}

function HoverPreviewTitle({ children }: { children: React.ReactNode }) {
  return <p className="mt-1 line-clamp-2 font-medium text-foreground wrap-anywhere">{children}</p>
}

function HoverPreviewMeta({ children, className }: { children: React.ReactNode; className?: string }) {
  return <p className={cn("mt-1 text-xs text-muted-foreground", className)}>{children}</p>
}

function HoverPreviewExcerpt({ text, className }: { text: string; className?: string }) {
  return <p className={cn("mt-2 line-clamp-3 whitespace-pre-line text-foreground/80 wrap-anywhere", className)}>{text}</p>
}

/** While the preview is being asked for: two still bars, as the Board draws a wait (AUI-219: nothing pulses or spins). */
function HoverPreviewLoading() {
  return (
    <div className="mt-2 flex flex-col gap-1.5" aria-busy>
      <div className="h-3 w-3/4 rounded bg-foreground/[0.08]" />
      <div className="h-3 w-1/2 rounded bg-foreground/[0.08]" />
    </div>
  )
}

export { HoverPreview, HoverPreviewExcerpt, HoverPreviewHeader, HoverPreviewLoading, HoverPreviewMeta, HoverPreviewTitle }
