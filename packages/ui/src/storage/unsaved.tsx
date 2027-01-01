import { useEffect, useState } from "react"

import type { useRefusedWords } from "../hooks/use-refused-words"
import { copyText } from "../input/clipboard"
import { Notice } from "../kit/notice"
import { saveName } from "../text/save-name"

/**
 * What a page says over a document whose last changes its file refused: that they are only here, why, and the two ways
 * to keep them. It stays until they are saved, so nobody closes the page thinking they are: closing a tab in Alto asks
 * an app nothing. A page without the kit has alto-ui/kit/shared.css and alto-ui/kit/notice.css for it.
 *
 * `why`: the file's words, a sentence, for a write it refused. Not for one whose answer was lost, which may be saved
 * (carriedOut). `text`: all of it as it is here. `name`: what the download is called. `next`: the next
 * change is another try, for somebody who can make one, while no try is on its way by itself. `kept`: the browser keeps them
 * for the next page (apps/shared/words-left.ts). `onClose`: for changes that can't be saved any more, which stay until the person puts them away.
 */
export function Unsaved({ why, text, name, next, kept, onClose }: { why: string; text: () => string; name: string; next?: boolean; kept?: boolean; onClose?: () => void }) {
  const [copied, setCopied] = useState<"Copied" | "Couldn't copy">()
  useEffect(() => {
    if (!copied) return
    const over = setTimeout(() => setCopied(undefined), 3000)
    return () => clearTimeout(over)
  }, [copied])
  const copy = () => void copyText(text()).then(() => setCopied("Copied"), () => setCopied("Couldn't copy"))
  return (
    <Notice
      tone="problem"
      onClose={onClose}
      title="Your last changes aren't saved"
      action={[
        { label: copied ?? "Copy text", run: copy },
        { label: "Download", run: () => download(text(), name) },
      ]}
    >
      {why} {kept ? "Keep a copy: they are only in this browser." : "Keep a copy before you close this: they are only on this page."}
      {next && " Alto tries again after your next change."}
    </Notice>
  )
}

/** Words to keep until the person who wrote them dismisses them. */
export function RefusedWords({ words, name }: { words: ReturnType<typeof useRefusedWords>; name: string }) {
  const { refused, dismiss } = words
  if (!refused) return null
  return (
    <div className="refused-words">
      <Unsaved why={refused.why} text={() => refused.text} name={name} onClose={dismiss} />
    </div>
  )
}

/** Has the browser save `text` as a file called `name`. */
export function download(text: string, name: string) {
  const url = URL.createObjectURL(new Blob([text], { type: "text/plain" }))
  const a = document.createElement("a")
  a.href = url
  const ending = /(?<=.)\.[a-z0-9]{1,16}$/i.exec(name)?.[0] ?? ""
  a.download = saveName(name.slice(0, name.length - ending.length), ending, "Text")
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 60_000)
}
