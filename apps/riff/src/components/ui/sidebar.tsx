"use client"

import * as React from "react"

import { useIsMobile } from "../../hooks/use-mobile"
import { Button, cn } from "alto-ui";
import { shortcutKey } from "alto-ui/keys";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "./sheet"
import { PanelLeftIcon } from "lucide-react"

const SIDEBAR_WIDTH_MOBILE = "18rem"
/** How far the rail must be dragged before it resizes instead of toggling. */
const RAIL_DRAG_THRESHOLD = 3

type SidebarContextProps = {
  state: "expanded" | "collapsed"
  open: boolean
  setOpen: (open: boolean) => void
  openMobile: boolean
  setOpenMobile: (open: boolean) => void
  isMobile: boolean
  toggleSidebar: () => void
  /** Width on desktop, in pixels; the rail drags it between minWidth and maxWidth. */
  width: number
  setWidth: (width: number) => void
  minWidth: number
  maxWidth: () => number
  /** True while the rail is being dragged, so the open/close transitions don't lag behind the pointer. */
  resizing: boolean
  setResizing: (resizing: boolean) => void
}

const SidebarContext = React.createContext<SidebarContextProps | null>(null)

function useSidebar() {
  const context = React.useContext(SidebarContext)
  if (!context) throw new Error("useSidebar must be used within a SidebarProvider.")
  return context
}

/**
 * State for one sidebar, on the right, controlled by its owner (open and width, which the owner may remember), with
 * its keyboard shortcut and its sheet on a phone.
 */
function SidebarProvider({
  open,
  onOpenChange,
  keyboardShortcut = null,
  width,
  onWidthChange,
  minWidth = 200,
  maxWidth = 480,
  className,
  style,
  children,
  ...props
}: React.ComponentProps<"div"> & {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Toggles with Ctrl/Cmd and this key; null for none. */
  keyboardShortcut?: string | null
  width: number
  onWidthChange: (width: number) => void
  minWidth?: number
  /** Pixels, or a function for a limit that depends on the window. */
  maxWidth?: number | (() => number)
}) {
  const isMobile = useIsMobile()
  const [openMobile, setOpenMobile] = React.useState(false)

  const setOpen = React.useCallback(
    (value: boolean | ((value: boolean) => boolean)) => onOpenChange(typeof value === "function" ? value(open) : value),
    [onOpenChange, open]
  )
  const maxWidthFn = React.useCallback(() => (typeof maxWidth === "function" ? maxWidth() : maxWidth), [maxWidth])
  // A width kept from a wider window still fits this one: drawn at most maxWidth now, and again whenever it resizes.
  const [, setWindowWidth] = React.useState(0)
  React.useEffect(() => {
    const resized = () => setWindowWidth(window.innerWidth)
    window.addEventListener("resize", resized)
    return () => window.removeEventListener("resize", resized)
  }, [])
  const shownWidth = Math.min(width, maxWidthFn())
  const [resizing, setResizing] = React.useState(false)

  // Helper to toggle the sidebar.
  const toggleSidebar = React.useCallback(() => {
    return isMobile ? setOpenMobile((open) => !open) : setOpen((open) => !open)
  }, [isMobile, setOpen, setOpenMobile])

  // Adds a keyboard shortcut to toggle the sidebar.
  React.useEffect(() => {
    if (!keyboardShortcut) return
    const handleKeyDown = (event: KeyboardEvent) => {
      if (
        shortcutKey(event) === keyboardShortcut &&
        (event.metaKey || event.ctrlKey) &&
        !event.shiftKey &&
        !event.altKey
      ) {
        event.preventDefault()
        // Once for a key that is held.
        if (!event.repeat) toggleSidebar()
      }
    }

    window.addEventListener("keydown", handleKeyDown)
    return () => window.removeEventListener("keydown", handleKeyDown)
  }, [toggleSidebar, keyboardShortcut])

  // We add a state so that we can do data-state="expanded" or "collapsed".
  // This makes it easier to style the sidebar with Tailwind classes.
  const state = open ? "expanded" : "collapsed"

  const contextValue = React.useMemo<SidebarContextProps>(
    () => ({
      state,
      open,
      setOpen,
      isMobile,
      openMobile,
      setOpenMobile,
      toggleSidebar,
      width: shownWidth,
      setWidth: onWidthChange,
      minWidth,
      maxWidth: maxWidthFn,
      resizing,
      setResizing,
    }),
    [state, open, setOpen, isMobile, openMobile, setOpenMobile, toggleSidebar, shownWidth, onWidthChange, minWidth, maxWidthFn, resizing]
  )
  return (
      <SidebarContext.Provider value={contextValue}>
        <div
          data-slot="sidebar-wrapper"
          style={
            {
              "--sidebar-width": `${shownWidth}px`,
              ...style,
            } as React.CSSProperties
          }
          className={cn(
            "flex min-h-svh w-full",
            className
          )}
          {...props}
        >
          {children}
        </div>
      </SidebarContext.Provider>
  )
}

function Sidebar({ className, children, dir, ...props }: React.ComponentProps<"div">) {
  const { isMobile, state, openMobile, setOpenMobile, resizing } = useSidebar()

  if (isMobile) {
    return (
      <Sheet open={openMobile} onOpenChange={setOpenMobile} {...props}>
        <SheetContent
          dir={dir}
          data-sidebar="sidebar"
          data-slot="sidebar"
          data-mobile="true"
          className="w-(--sidebar-width) bg-sidebar p-0 text-sidebar-foreground [&>button]:hidden"
          style={
            {
              "--sidebar-width": SIDEBAR_WIDTH_MOBILE,
            } as React.CSSProperties
          }
          side="right"
        >
          <SheetHeader className="sr-only">
            <SheetTitle>Sidebar</SheetTitle>
            <SheetDescription>Displays the mobile sidebar.</SheetDescription>
          </SheetHeader>
          <div className="flex h-full w-full flex-col">{children}</div>
        </SheetContent>
      </Sheet>
    )
  }

  return (
    <div
      className="group hidden text-sidebar-foreground md:block"
      data-state={state}
      data-collapsible={state === "collapsed" ? "offcanvas" : ""}
      data-resizing={resizing || undefined}
      data-slot="sidebar"
    >
      {/* This is what handles the sidebar gap on desktop */}
      <div
        data-slot="sidebar-gap"
        className={cn(
          "relative w-(--sidebar-width) bg-transparent transition-[width] duration-200 ease-out group-data-resizing:transition-none",
          "group-data-[collapsible=offcanvas]:w-0",
          "rotate-180"
        )}
      />
      <div
        data-slot="sidebar-container"
        className={cn(
          "fixed inset-y-0 right-0 z-10 hidden h-svh w-(--sidebar-width) border-l transition-[right,width] duration-200 ease-out group-data-resizing:transition-none group-data-[collapsible=offcanvas]:right-[calc(var(--sidebar-width)*-1)] md:flex",
          className
        )}
        {...props}
      >
        <div
          data-sidebar="sidebar"
          data-slot="sidebar-inner"
          className="flex size-full flex-col bg-sidebar"
        >
          {children}
        </div>
      </div>
    </div>
  )
}

function SidebarTrigger({
  className,
  onClick,
  children,
  ...props
}: React.ComponentProps<typeof Button>) {
  const { toggleSidebar } = useSidebar()

  return (
    <Button
      data-sidebar="trigger"
      data-slot="sidebar-trigger"
      variant="ghost"
      size="icon-sm"
      className={cn(className)}
      onClick={(event) => {
        onClick?.(event)
        toggleSidebar()
      }}
      {...props}
    >
      {children ?? <PanelLeftIcon />}
      <span className="sr-only">Toggle Sidebar</span>
    </Button>
  )
}

/**
 * The strip along the sidebar's inner edge (or the window's edge while it is closed): clicking toggles the sidebar,
 * dragging resizes it.
 */
function SidebarRail({ className, ...props }: React.ComponentProps<"button">) {
  const { toggleSidebar, open, width, setWidth, minWidth, maxWidth, setResizing } = useSidebar()
  const drag = React.useRef<{ x: number; width: number; dir: 1 | -1; moved: boolean } | null>(null)

  return (
    <button
      data-sidebar="rail"
      data-slot="sidebar-rail"
      aria-label="Toggle Sidebar"
      tabIndex={-1}
      onPointerDown={(event) => {
        if (event.button !== 0) return
        event.currentTarget.setPointerCapture(event.pointerId)
        // On the right: dragging left widens it.
        drag.current = { x: event.clientX, width, dir: -1, moved: false }
      }}
      onPointerMove={(event) => {
        const current = drag.current
        if (!current || !open) return
        const dx = event.clientX - current.x
        if (!current.moved && Math.abs(dx) < RAIL_DRAG_THRESHOLD) return
        if (!current.moved) setResizing(true)
        current.moved = true
        setWidth(Math.round(Math.min(maxWidth(), Math.max(minWidth, current.width + dx * current.dir))))
      }}
      onPointerUp={() => {
        const current = drag.current
        drag.current = null
        if (current?.moved) setResizing(false)
        else if (current) toggleSidebar()
      }}
      onPointerCancel={() => {
        if (drag.current?.moved) setResizing(false)
        drag.current = null
      }}
      // Pointer clicks are handled on pointer up; this is the keyboard.
      onClick={(event) => event.detail === 0 && toggleSidebar()}
      title="Toggle Sidebar"
      className={cn(
        "absolute inset-y-0 z-20 hidden w-4 touch-pan-y transition-all ease-linear left-0 after:absolute after:inset-y-0 after:start-1/2 after:w-[2px] hover:after:bg-sidebar-border sm:flex ltr:-translate-x-1/2 rtl:-translate-x-1/2",
        "in-data-[state=expanded]:cursor-col-resize",
        "[[data-state=collapsed]_&]:cursor-w-resize",
        "group-data-[collapsible=offcanvas]:translate-x-0 group-data-[collapsible=offcanvas]:after:left-full hover:group-data-[collapsible=offcanvas]:bg-sidebar",
        "[[data-collapsible=offcanvas]_&]:-left-2",
        className
      )}
      {...props}
    />
  )
}

export { Sidebar, SidebarProvider, SidebarRail, SidebarTrigger, useSidebar }
