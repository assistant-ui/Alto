import * as React from "react"
import { MENU_MOTION } from "./classes"
import { cn } from "./cn"
import { Popover as PopoverPrimitive } from "radix-ui"

/**
 * A box that hangs from a button and holds things a menu can't: a field to type in, links, a value to copy (a branch
 * picker with its filter, a clone address). Tab moves through it; Escape or a click elsewhere closes it. Shown as the
 * menus are (dropdown-menu.tsx): the popover's color, a hairline and a quick fade and zoom.
 */
function Popover({
  ...props
}: React.ComponentProps<typeof PopoverPrimitive.Root>) {
  return <PopoverPrimitive.Root data-slot="popover" {...props} />
}

function PopoverTrigger({
  ...props
}: React.ComponentProps<typeof PopoverPrimitive.Trigger>) {
  return <PopoverPrimitive.Trigger data-slot="popover-trigger" {...props} />
}

function PopoverContent({
  className,
  align = "start",
  sideOffset = 4,
  collisionPadding = 8,
  container,
  ...props
}: React.ComponentProps<typeof PopoverPrimitive.Content> & {
  /** Where it is drawn, for one in an open <dialog>, which is over everything outside it. */
  container?: HTMLElement | null
}) {
  return (
    <PopoverPrimitive.Portal container={container}>
      <PopoverPrimitive.Content
        data-slot="popover-content"
        align={align}
        sideOffset={sideOffset}
        collisionPadding={collisionPadding}
        className={cn(
          "z-50 max-h-(--radix-popover-content-available-height) w-72 max-w-[calc(100vw-1rem)] origin-(--radix-popover-content-transform-origin) overflow-y-auto rounded-surface bg-popover p-1 text-sm text-popover-foreground shadow-md ring-1 ring-foreground/10 outline-none",
          MENU_MOTION,
          className
        )}
        {...props}
      />
    </PopoverPrimitive.Portal>
  )
}

/** What it hangs from, where something else opens it: `virtualRef`, an element there already. */
const PopoverAnchor = PopoverPrimitive.Anchor

export { Popover, PopoverAnchor, PopoverContent, PopoverTrigger }
