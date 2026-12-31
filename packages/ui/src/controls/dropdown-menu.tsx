import * as React from "react"
import { createPortal } from "react-dom"
import { MENU_MOTION } from "./classes"
import { cn } from "./cn"
import { DropdownMenu as DropdownMenuPrimitive } from "radix-ui"
import { CheckIcon, ChevronRightIcon } from "lucide-react"

/**
 * Narrow screens (a phone): a submenu opens in place under its row, inside the menu. Beside the menu there's
 * no room: Radix flips it to the other side and it runs off the screen's edge (it can't shift along that axis).
 */
const NARROW = "(max-width: 639px)"
const subscribeNarrow = (cb: () => void) => {
  if (typeof matchMedia !== "function") return () => {}
  const q = matchMedia(NARROW)
  q.addEventListener("change", cb)
  return () => q.removeEventListener("change", cb)
}
const isNarrow = () => typeof matchMedia === "function" && matchMedia(NARROW).matches
const useNarrow = () => React.useSyncExternalStore(subscribeNarrow, isNarrow, () => false)

/** Set inside an in-place submenu: whether it's open and the toggle its row flips. */
const InlineSub = React.createContext<{ open: boolean; toggle: () => void } | null>(null)

/**
 * Every menu closes as files are dragged onto the page. An open menu holds the rest of the page from the pointer, the
 * drag's too, so the drop went nowhere; closed as the drag comes in, the page takes it where it lands, as with no menu
 * open. A dragged text leaves it open.
 */
function DropdownMenu({
  open: openProp,
  defaultOpen,
  onOpenChange,
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.Root>) {
  const [own, setOwn] = React.useState(defaultOpen ?? false)
  const open = openProp ?? own
  const told = React.useRef(onOpenChange)
  told.current = onOpenChange
  const change = React.useCallback((next: boolean) => {
    if (openProp === undefined) setOwn(next)
    told.current?.(next)
  }, [openProp])
  React.useEffect(() => {
    if (!open) return
    // Capture, on the window: with the page held from the pointer, the drag's first target is the root, under nothing.
    const onDrag = (e: DragEvent) => void (e.dataTransfer?.types.includes("Files") && change(false))
    window.addEventListener("dragenter", onDrag, true)
    return () => window.removeEventListener("dragenter", onDrag, true)
  }, [open, change])
  return <DropdownMenuPrimitive.Root data-slot="dropdown-menu" open={open} onOpenChange={change} {...props} />
}

function DropdownMenuTrigger({
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.Trigger>) {
  return (
    <DropdownMenuPrimitive.Trigger
      data-slot="dropdown-menu-trigger"
      {...props}
    />
  )
}

/**
 * In the trigger's place, for a menu that something else opens: it hangs `at` an element, such as a button that only
 * says to open it, or at a point, such as a right-click's. The menu's code can load once the first one opens, as
 * nothing of it is on the page before. Name the menu with an aria-label, and give the focus back in onCloseAutoFocus.
 */
function DropdownMenuAnchor({ at }: { at: Element | { x: number; y: number } }) {
  const [box] = React.useState(() => (at instanceof Element ? at.getBoundingClientRect() : { left: at.x, top: at.y, width: 0, height: 0 }))
  return createPortal(
    <DropdownMenuPrimitive.Trigger asChild>
      <span aria-hidden tabIndex={-1} style={{ position: "fixed", left: box.left, top: box.top, width: box.width, height: box.height, visibility: "hidden", pointerEvents: "none" }} />
    </DropdownMenuPrimitive.Trigger>,
    document.body
  )
}

/** A checkbox or radio row: room on the right for its mark. */
const CHOICE_ROW = "relative flex cursor-default items-center gap-1.5 min-h-item rounded-control py-1 pr-8 pl-1.5 text-sm outline-hidden select-none focus:bg-accent focus:text-accent-foreground focus:[&_svg]:text-accent-foreground focus:[&_.text-muted-foreground]:text-accent-foreground data-disabled:pointer-events-none data-disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4"

/** Where the menu is drawn, for its submenus: the page's end, unless it was given a `container`. */
const Container = React.createContext<HTMLElement | null | undefined>(undefined)

/**
 * `still`: it opens and closes at once, with no motion (a menu on the board, which stays still). `container`: where it
 * is drawn, for a menu in an open <dialog>, which is over everything outside it. Enter or Space held down picks once: the
 * key that opened the menu doesn't pick its first row too.
 */
function DropdownMenuContent({
  className,
  align = "start",
  sideOffset = 4,
  collisionPadding = 8,
  still,
  container,
  children,
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.Content> & { still?: boolean; container?: HTMLElement | null }) {
  return (
    <DropdownMenuPrimitive.Portal container={container}>
      <DropdownMenuPrimitive.Content
        data-slot="dropdown-menu-content"
        sideOffset={sideOffset}
        collisionPadding={collisionPadding}
        align={align}
        className={cn("z-50 max-h-(--radix-dropdown-menu-content-available-height) w-(--radix-dropdown-menu-trigger-width) min-w-32 has-[[data-inline]]:w-auto has-[[data-inline]]:max-w-[calc(100vw-1rem)] origin-(--radix-dropdown-menu-content-transform-origin) overflow-x-hidden overflow-y-auto rounded-surface bg-popover p-1 text-popover-foreground shadow-md ring-1 ring-foreground/10 data-[state=closed]:overflow-hidden", !still && MENU_MOTION, className )}
        {...props}
        onKeyDownCapture={(e) => {
          props.onKeyDownCapture?.(e)
          if (!e.repeat || (e.key !== "Enter" && e.key !== " ")) return
          e.preventDefault()
          e.stopPropagation()
        }}
      >
        <Container.Provider value={container}>{children}</Container.Provider>
      </DropdownMenuPrimitive.Content>
    </DropdownMenuPrimitive.Portal>
  )
}

// A focused item, and its icons and muted text, take the accent's ink. A child with another colour of its own keeps
// it; give it group-focus/dropdown-menu-item:text-accent-foreground to follow.
function DropdownMenuItem({
  className,
  variant = "default",
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.Item> & {
  variant?: "default" | "destructive"
}) {
  return (
    <DropdownMenuPrimitive.Item
      data-slot="dropdown-menu-item"
      data-variant={variant}
      className={cn(
        "group/dropdown-menu-item relative flex cursor-default items-center gap-1.5 min-h-item rounded-control px-1.5 py-1 text-sm outline-hidden select-none focus:bg-accent focus:text-accent-foreground not-data-[variant=destructive]:focus:[&_svg]:text-accent-foreground not-data-[variant=destructive]:focus:[&_.text-muted-foreground]:text-accent-foreground data-[variant=destructive]:text-destructive data-[variant=destructive]:focus:bg-destructive/10 data-[variant=destructive]:focus:text-destructive dark:data-[variant=destructive]:focus:bg-destructive/20 data-disabled:pointer-events-none data-disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4 data-[variant=destructive]:*:[svg]:text-destructive",
        className
      )}
      {...props}
    />
  )
}

function DropdownMenuCheckboxItem({
  className,
  children,
  checked,
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.CheckboxItem> & {
}) {
  return (
    <DropdownMenuPrimitive.CheckboxItem
      data-slot="dropdown-menu-checkbox-item"
      className={cn(
        CHOICE_ROW,
        className
      )}
      checked={checked}
      {...props}
    >
      <span
        className="pointer-events-none absolute right-2 flex items-center justify-center"
        data-slot="dropdown-menu-checkbox-item-indicator"
      >
        <DropdownMenuPrimitive.ItemIndicator>
          <CheckIcon
          />
        </DropdownMenuPrimitive.ItemIndicator>
      </span>
      {children}
    </DropdownMenuPrimitive.CheckboxItem>
  )
}

function DropdownMenuRadioGroup({
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.RadioGroup>) {
  return (
    <DropdownMenuPrimitive.RadioGroup
      data-slot="dropdown-menu-radio-group"
      {...props}
    />
  )
}

function DropdownMenuRadioItem({
  className,
  children,
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.RadioItem> & {
}) {
  return (
    <DropdownMenuPrimitive.RadioItem
      data-slot="dropdown-menu-radio-item"
      className={cn(
        CHOICE_ROW,
        className
      )}
      {...props}
    >
      <span
        className="pointer-events-none absolute right-2 flex items-center justify-center"
        data-slot="dropdown-menu-radio-item-indicator"
      >
        <DropdownMenuPrimitive.ItemIndicator>
          <CheckIcon
          />
        </DropdownMenuPrimitive.ItemIndicator>
      </span>
      {children}
    </DropdownMenuPrimitive.RadioItem>
  )
}

function DropdownMenuLabel({
  className,
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.Label> & {
}) {
  return (
    <DropdownMenuPrimitive.Label
      data-slot="dropdown-menu-label"
      className={cn(
        "px-1.5 py-1 text-xs font-medium text-muted-foreground",
        className
      )}
      {...props}
    />
  )
}

function DropdownMenuSeparator({
  className,
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.Separator>) {
  return (
    <DropdownMenuPrimitive.Separator
      data-slot="dropdown-menu-separator"
      className={cn("-mx-1 my-1 h-px bg-border", className)}
      {...props}
    />
  )
}

function DropdownMenuShortcut({
  className,
  ...props
}: React.ComponentProps<"span">) {
  return (
    <span
      data-slot="dropdown-menu-shortcut"
      className={cn(
        "ml-auto text-xs tracking-widest text-muted-foreground group-focus/dropdown-menu-item:text-accent-foreground",
        className
      )}
      {...props}
    />
  )
}

function DropdownMenuSub({
  open: openProp,
  defaultOpen,
  onOpenChange,
  children,
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.Sub>) {
  const narrow = useNarrow()
  const [own, setOwn] = React.useState(defaultOpen ?? false)
  const open = openProp ?? own
  const inline = React.useMemo(
    () => ({ open, toggle: () => (setOwn(!open), onOpenChange?.(!open)) }),
    [open, onOpenChange]
  )
  if (narrow) return <InlineSub.Provider value={inline}>{children}</InlineSub.Provider>
  return (
    <DropdownMenuPrimitive.Sub data-slot="dropdown-menu-sub" open={openProp} defaultOpen={defaultOpen} onOpenChange={onOpenChange} {...props}>
      {children}
    </DropdownMenuPrimitive.Sub>
  )
}

function DropdownMenuSubTrigger({
  className,
  children,
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.SubTrigger> & {
}) {
  const inline = React.useContext(InlineSub)
  const rowClass = "flex cursor-default items-center gap-1.5 min-h-item rounded-control px-1.5 py-1 text-sm outline-hidden select-none focus:bg-accent focus:text-accent-foreground not-data-[variant=destructive]:focus:[&_svg]:text-accent-foreground not-data-[variant=destructive]:focus:[&_.text-muted-foreground]:text-accent-foreground data-open:bg-accent data-open:text-accent-foreground [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4"
  if (inline) {
    // In place (a phone): the row toggles its submenu open under it and the menu stays open.
    const { textValue, disabled, ...rest } = props
    return (
      <DropdownMenuPrimitive.Item
        data-slot="dropdown-menu-sub-trigger"
        data-state={inline.open ? "open" : "closed"}
        data-open={inline.open ? "" : undefined}
        aria-expanded={inline.open}
        textValue={textValue}
        disabled={disabled}
        onSelect={(e) => (e.preventDefault(), inline.toggle())}
        className={cn(rowClass, className)}
        {...(rest as React.ComponentProps<typeof DropdownMenuPrimitive.Item>)}
      >
        {children}
        <ChevronRightIcon className={cn("ml-auto transition-transform duration-100", inline.open && "rotate-90")} />
      </DropdownMenuPrimitive.Item>
    )
  }
  return (
    <DropdownMenuPrimitive.SubTrigger
      data-slot="dropdown-menu-sub-trigger"
      className={cn(rowClass, className)}
      {...props}
    >
      {children}
      <ChevronRightIcon className="ml-auto" />
    </DropdownMenuPrimitive.SubTrigger>
  )
}

function DropdownMenuSubContent({
  className,
  children,
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.SubContent>) {
  const inline = React.useContext(InlineSub)
  const container = React.useContext(Container)
  const ref = React.useRef<HTMLDivElement>(null)
  React.useEffect(() => {
    if (inline?.open) ref.current?.scrollIntoView?.({ block: "nearest" })
  }, [inline?.open])
  if (inline) {
    if (!inline.open) return null
    // In place: its items under the row, indented; the menu widens to fit them, up to the screen's width.
    return (
      <DropdownMenuPrimitive.Group
        ref={ref}
        data-slot="dropdown-menu-sub-content"
        data-inline=""
        className={cn(className, "my-0.5 ml-3 w-auto max-w-full border-l border-border pl-1")}
      >
        {children}
      </DropdownMenuPrimitive.Group>
    )
  }
  // Beside the menu, not in it: a menu that scrolls, or is glass (a backdrop-filter), would cut it off at its edge.
  return (
    <DropdownMenuPrimitive.Portal container={container}>
      <DropdownMenuPrimitive.SubContent
        data-slot="dropdown-menu-sub-content"
        className={cn("z-50 min-w-[96px] origin-(--radix-dropdown-menu-content-transform-origin) overflow-hidden rounded-surface bg-popover p-1 text-popover-foreground shadow-lg ring-1 ring-foreground/10", MENU_MOTION, className )}
        {...props}
      >
        {children}
      </DropdownMenuPrimitive.SubContent>
    </DropdownMenuPrimitive.Portal>
  )
}

export {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuAnchor,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuItem,
  DropdownMenuCheckboxItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuSub,
  DropdownMenuSubTrigger,
  DropdownMenuSubContent,
}
