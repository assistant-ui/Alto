import { useMemo, useRef, type ComponentProps } from "react"

import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "../controls/alert-dialog"
import { Toasts } from "../kit/toasts"
import type { Moved } from "./move-in"

/**
 * What a page drawn with alto-ui shows of its moves (useMoveIn): the kit's toast, and the question. Closed without an
 * answer, it stays here. `file`: its connection, for the same toasts to say that it is down. The page's CSS has the toast's: alto-ui/kit/shared.css and alto-ui/kit/toasts.css.
 */
export function MoveNotes({ moved: { toast, close, question: now }, ...file }: { moved: Moved } & Pick<ComponentProps<typeof Toasts>, "connection" | "canEdit">) {
  // Its words stay while it closes.
  const last = useRef(now)
  if (now) last.current = now
  const question = last.current
  const toasts = useMemo(() => (toast ? [toast] : []), [toast])
  return (
    <>
      <Toasts {...file} toasts={toasts} onClose={close} />
      <AlertDialog open={!!now} onOpenChange={(open) => !open && now?.keep.run()}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{question?.title}</AlertDialogTitle>
            <AlertDialogDescription>{question?.text}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{question?.keep.label}</AlertDialogCancel>
            <AlertDialogAction
              onClick={(e) => {
                // Its closing would answer for them that it stays.
                e.preventDefault()
                question?.move.run()
              }}
            >
              {question?.move.label}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}
