// What an app gives a widget to show and change. The app's own is drawn as it is now, however late or often it comes:
// a widget with a copy would show old words, and write them over what somebody else wrote since. So the app gives each
// change back at once, as to any controlled field, and one that merges what others write keeps the caret and the letters
// that are still on their way.
import { useRef, useState } from "react";

/**
 * `given` as it is, for an app that hears of each change (`onChange`). Without that, or while nothing is given, changes
 * stay here, until the app gives something else. `first`: what there is when nothing is given.
 */
export function useGiven<T>(given: T | undefined, onChange: unknown, first: T) {
  const [own, setOwn] = useState<{ over?: string; value: T }>();
  const over = JSON.stringify(given);
  // Gone for good: after a sign-out, what was written before must not come back.
  if (own && own.over !== over) setOwn(undefined);
  const theirs = given !== undefined && !!onChange;
  const value = !theirs && own && own.over === over ? own.value : (given ?? first);
  const now = useRef({ value, over, theirs });
  now.current = { value, over, theirs };
  const put = (next: (was: T) => T) => {
    const at = now.current;
    if (at.theirs) return;
    at.value = next(at.value);
    setOwn({ over: at.over, value: at.value });
  };
  return [value, put] as const;
}
