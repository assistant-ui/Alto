// The handle field of Connect for an Atmosphere account: a handle, never a DID, suggested as it's typed
// (https://atproto.com/guides/product-guidelines), so nobody needs to know which server their account is on. The
// browser's own list shows the suggestions: the kit's Autocomplete needs the kit's menu styles, which the shell doesn't load.
import { useEffect, useId, useState } from "react";

/** An index of accounts across the network, not only Bluesky's (typeahead.waow.tech): what it finds is only a suggestion. */
const TYPEAHEAD = "https://typeahead.waow.tech/xrpc/app.bsky.actor.searchActorsTypeahead";

export function HandleField({ value, disabled, onChange }: { value: string; disabled?: boolean; onChange: (value: string) => void }) {
  const list = useId();
  const [options, setOptions] = useState<string[]>([]);
  useEffect(() => {
    const q = value.trim().replace(/^@/, "");
    if (q.length < 2 || q.startsWith("did:")) return setOptions([]);
    const stop = new AbortController();
    const wait = setTimeout(() => {
      void fetch(`${TYPEAHEAD}?${new URLSearchParams({ q, limit: "6" })}`, { signal: stop.signal, credentials: "omit" })
        .then((res) => (res.ok ? (res.json() as Promise<{ actors?: { handle?: unknown }[] }>) : { actors: [] }))
        .then((b) => setOptions((b.actors ?? []).flatMap((a) => (typeof a.handle === "string" && a.handle !== "handle.invalid" ? [a.handle] : []))))
        // No suggestions: the handle typed still connects.
        .catch(() => {});
    }, 200);
    return () => {
      clearTimeout(wait);
      stop.abort();
    };
  }, [value]);
  return (
    <>
      <input className="[&::-webkit-calendar-picker-indicator]:hidden" value={value} onChange={(e) => onChange(e.target.value)} list={list} disabled={disabled} placeholder="alice.bsky.social" aria-label="Your handle" autoCapitalize="none" autoCorrect="off" autoComplete="off" spellCheck={false} />
      <datalist id={list}>
        {options.map((h) => (
          <option key={h} value={h} />
        ))}
      </datalist>
    </>
  );
}
