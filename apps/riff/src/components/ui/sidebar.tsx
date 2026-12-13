"use client"

import * as React from "react"
import { cn } from "@/lib/utils"

import { useIsMobile } from "@/hooks/use-mobile"
import { Button } from "appos-ui";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet"
import { PanelLeftIcon } from "lucide-react"

const SIDEBAR_COOKIE_NAME = "sidebar_state"
const SIDEBAR_COOKIE_MAX_AGE = 60 * 60 * 24 * 7
const SIDEBAR_WIDTH = 256
const SIDEBAR_WIDTH_MOBILE = "18rem"
const SIDEBAR_KEYBOARD_SHORTCUT = "b"
/** How far the rail must be dragged before it resizes instead of toggling. */
const RAIL_DRAG_THRESHOLD = 3

type SidebarContextProps = {
  name: string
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

/** The nearest sidebar. */
const SidebarContext = React.createContext<SidebarContextProps | null>(null)
/** Every sidebar above this point by name, so a control can reach one that isn't the nearest. */
const SidebarRegistryContext = React.createContext<Record<string, SidebarContextProps>>({})

/** The nearest sidebar, or the one with this name when several are nested. */
function useSidebar(name?: string) {
  const nearest = React.useContext(SidebarContext)
  const registry = React.useContext(SidebarRegistryContext)
  const context = name === undefined ? nearest : registry[name]
  if (!context) {
    throw new Error(name === undefined ? "useSidebar must be used within a SidebarProvider." : `No sidebar named "${name}" above this component.`)
  }

  return context
}

const readStoredWidth = (key: string) => {
  try {
    const stored = Number(localStorage.getItem(key))
    return Number.isFinite(stored) && stored > 0 ? stored : undefined
  } catch {
    return undefined
  }
}

/**
 * State for one sidebar. Providers can be nested (one per side): each sidebar keeps its own open state (remembered in
 * `cookieName`), width (remembered in localStorage), keyboard shortcut, and mobile sheet.
 */
function SidebarProvider({
  name = "sidebar",
  defaultOpen = true,
  open: openProp,
  onOpenChange: setOpenProp,
  cookieName = SIDEBAR_COOKIE_NAME,
  keyboardShortcut = SIDEBAR_KEYBOARD_SHORTCUT,
  defaultWidth = SIDEBAR_WIDTH,
  width: widthProp,
  onWidthChange,
  minWidth = 200,
  maxWidth = 480,
  className,
  style,
  children,
  ...props
}: React.ComponentProps<"div"> & {
  name?: string
  defaultOpen?: boolean
  open?: boolean
  onOpenChange?: (open: boolean) => void
  cookieName?: string
  /** Toggles with Ctrl/Cmd and this key; null for none. */
  keyboardShortcut?: string | null
  defaultWidth?: number
  width?: number
  onWidthChange?: (width: number) => void
  minWidth?: number
  /** Pixels, or a function for a limit that depends on the window. */
  maxWidth?: number | (() => number)
}) {
  const isMobile = useIsMobile()
  const [openMobile, setOpenMobile] = React.useState(false)

  // This is the internal state of the sidebar.
  // We use openProp and setOpenProp for control from outside the component.
  const [_open, _setOpen] = React.useState(defaultOpen)
  const open = openProp ?? _open
  const setOpen = React.useCallback(
    (value: boolean | ((value: boolean) => boolean)) => {
      const openState = typeof value === "function" ? value(open) : value
      if (setOpenProp) {
        setOpenProp(openState)
      } else {
        _setOpen(openState)
      }

      // This sets the cookie to keep the sidebar state.
      document.cookie = `${cookieName}=${openState}; path=/; max-age=${SIDEBAR_COOKIE_MAX_AGE}`
    },
    [setOpenProp, open, cookieName]
  )

  const widthKey = `${cookieName}_width`
  const [_width, _setWidth] = React.useState(() => readStoredWidth(widthKey) ?? defaultWidth)
  const width = widthProp ?? _width
  const setWidth = React.useCallback(
    (next: number) => {
      if (onWidthChange) onWidthChange(next)
      else _setWidth(next)
      try {
        localStorage.setItem(widthKey, String(Math.round(next)))
      } catch {
        // Not remembered, but still applied.
      }
    },
    [onWidthChange, widthKey]
  )
  const maxWidthFn = React.useCallback(() => (typeof maxWidth === "function" ? maxWidth() : maxWidth), [maxWidth])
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
        event.key.toLowerCase() === keyboardShortcut &&
        (event.metaKey || event.ctrlKey) &&
        !event.shiftKey &&
        !event.altKey
      ) {
        event.preventDefault()
        toggleSidebar()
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
      name,
      state,
      open,
      setOpen,
      isMobile,
      openMobile,
      setOpenMobile,
      toggleSidebar,
      width,
      setWidth,
      minWidth,
      maxWidth: maxWidthFn,
      resizing,
      setResizing,
    }),
    [name, state, open, setOpen, isMobile, openMobile, setOpenMobile, toggleSidebar, width, setWidth, minWidth, maxWidthFn, resizing]
  )
  const registry = React.useContext(SidebarRegistryContext)
  const registryValue = React.useMemo(() => ({ ...registry, [name]: contextValue }), [registry, name, contextValue])

  return (
    <SidebarRegistryContext.Provider value={registryValue}>
      <SidebarContext.Provider value={contextValue}>
        <div
          data-slot="sidebar-wrapper"
          style={
            {
              "--sidebar-width": `${width}px`,
              ...style,
            } as React.CSSProperties
          }
          className={cn(
            "group/sidebar-wrapper flex min-h-svh w-full",
            className
          )}
          {...props}
        >
          {children}
        </div>
      </SidebarContext.Provider>
    </SidebarRegistryContext.Provider>
  )
}

function Sidebar({
  side = "left",
  className,
  children,
  dir,
  ...props
}: React.ComponentProps<"div"> & {
  side?: "left" | "right"
}) {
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
          side={side}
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
      className="group peer hidden text-sidebar-foreground md:block"
      data-state={state}
      data-collapsible={state === "collapsed" ? "offcanvas" : ""}
      data-side={side}
      data-resizing={resizing || undefined}
      data-slot="sidebar"
    >
      {/* This is what handles the sidebar gap on desktop */}
      <div
        data-slot="sidebar-gap"
        className={cn(
          "relative w-(--sidebar-width) bg-transparent transition-[width] duration-200 ease-out group-data-resizing:transition-none",
          "group-data-[collapsible=offcanvas]:w-0",
          "group-data-[side=right]:rotate-180"
        )}
      />
      <div
        data-slot="sidebar-container"
        data-side={side}
        className={cn(
          "fixed inset-y-0 z-10 hidden h-svh w-(--sidebar-width) transition-[left,right,width] duration-200 ease-out group-data-resizing:transition-none data-[side=left]:left-0 data-[side=left]:group-data-[collapsible=offcanvas]:left-[calc(var(--sidebar-width)*-1)] data-[side=right]:right-0 data-[side=right]:group-data-[collapsible=offcanvas]:right-[calc(var(--sidebar-width)*-1)] md:flex",
          "group-data-[side=left]:border-r group-data-[side=right]:border-l",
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
  sidebar,
  className,
  onClick,
  children,
  ...props
}: React.ComponentProps<typeof Button> & {
  /** The sidebar to toggle, by name; the nearest one by default. */
  sidebar?: string
}) {
  const { toggleSidebar } = useSidebar(sidebar)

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
        const side = event.currentTarget.closest("[data-side]")?.getAttribute("data-side")
        drag.current = { x: event.clientX, width, dir: side === "right" ? -1 : 1, moved: false }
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
        "absolute inset-y-0 z-20 hidden w-4 transition-all ease-linear group-data-[side=left]:-right-4 group-data-[side=right]:left-0 after:absolute after:inset-y-0 after:start-1/2 after:w-[2px] hover:after:bg-sidebar-border sm:flex ltr:-translate-x-1/2 rtl:-translate-x-1/2",
        "in-data-[state=expanded]:cursor-col-resize",
        "[[data-side=left][data-state=collapsed]_&]:cursor-e-resize [[data-side=right][data-state=collapsed]_&]:cursor-w-resize",
        "group-data-[collapsible=offcanvas]:translate-x-0 group-data-[collapsible=offcanvas]:after:left-full hover:group-data-[collapsible=offcanvas]:bg-sidebar",
        "[[data-side=left][data-collapsible=offcanvas]_&]:-right-2",
        "[[data-side=right][data-collapsible=offcanvas]_&]:-left-2",
        className
      )}
      {...props}
    />
  )
}

export { Sidebar, SidebarProvider, SidebarRail, SidebarTrigger, useSidebar }
