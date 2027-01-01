import * as React from "react"
import { createRoot } from "react-dom/client"

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "./alert-dialog"
import { Button } from "./button"
import { cn } from "./cn"

// Asking before something can't be undone. An app frame has no allow-modals, so window.confirm answers false at once:
// every ask is drawn in the page. confirm() is a dialog for any caller, React or not; ConfirmButton asks in place, on a
// second press, where a dialog would be too much (a row's Delete).

interface Ask {
  title: string
  /** What goes, and that it can't come back. */
  text?: string
  /** The destructive button's label: "Delete", "Remove". */
  action: string
}

type Asked = Ask & { answer: (yes: boolean) => void }

/** The one ask on screen; a new one answers it no. */
let current: Asked | undefined
let show: ((asked: Asked | undefined) => void) | undefined
/** What had the keyboard as the question came up. With no trigger of its own, the dialog gives it back to nothing. */
let back: HTMLElement | null = null

function Asking() {
  const [asked, setAsked] = React.useState(current)
  React.useEffect(() => {
    show = setAsked
    setAsked(current)
  }, [])
  const done = (yes: boolean) => {
    const was = current
    current = undefined
    setAsked(undefined)
    was?.answer(yes)
  }
  return (
    <AlertDialog open={!!asked} onOpenChange={(open) => !open && done(false)}>
      <AlertDialogContent
        // Unless the app has put the keyboard somewhere on the answer.
        onCloseAutoFocus={() => document.activeElement === document.body && back?.focus({ preventScroll: true })}
      >
        <AlertDialogHeader>
          <AlertDialogTitle>{asked?.title}</AlertDialogTitle>
          {asked?.text && <AlertDialogDescription>{asked.text}</AlertDialogDescription>}
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction variant="destructive" onClick={() => done(true)}>
            {asked?.action}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}

/** Asks in a dialog, Cancel first; true once they press the action. The dialog mounts itself on the first ask. */
function confirm(ask: Ask): Promise<boolean> {
  return new Promise((answer) => {
    const mounted = current !== undefined || show !== undefined
    // One that takes another's place keeps what that one was asked from.
    if (!current) back = document.activeElement as HTMLElement | null
    current?.answer(false)
    current = { ...ask, answer }
    if (show) return show(current)
    if (mounted) return
    const root = document.createElement("div")
    document.body.append(root)
    createRoot(root).render(<Asking />)
  })
}

/** A button that asks once more in place before it runs: its second press within 3 seconds runs `onConfirm`. */
function ConfirmButton({
  ask,
  onConfirm,
  children,
  className,
  variant = "ghost",
  size = "sm",
  ...props
}: Omit<React.ComponentProps<typeof Button>, "onClick"> & { ask: string; onConfirm: () => void }) {
  const [armed, setArmed] = React.useState(false)
  React.useEffect(() => {
    if (!armed) return
    const t = setTimeout(() => setArmed(false), 3000)
    return () => clearTimeout(t)
  }, [armed])
  return (
    <Button
      variant={variant}
      size={size}
      className={cn("text-destructive hover:bg-destructive/10 hover:text-destructive", className)}
      onClick={() => {
        setArmed(!armed)
        if (armed) onConfirm()
      }}
      {...props}
    >
      {armed ? ask : children}
    </Button>
  )
}

export { confirm, ConfirmButton }
