// Which row is which in a list whose things have no ids (a shortcut's steps, a layer's fills): the list before tells.

type Same<T> = (a: T, b: T) => boolean;

/**
 * Which one of `was` each one of `now` is, by what they say. Undefined for a new one, and where it could be either of two
 * alike. `alike`: whether one may have become the other where it stands; any may, unless it says. `appended`: new ones
 * come at the end (a layer's paints), so rows after which more came are the ones that were there, alike or not.
 */
export function rowOrigins<T>(was: readonly T[], now: readonly T[], same: Same<T>, alike: Same<T> = () => true, appended = false): (number | undefined)[] {
  const more = now.length - was.length;
  const least = Math.min(was.length, now.length);
  let top = 0;
  while (top < least && same(was[top]!, now[top]!)) top++;
  let end = 0;
  while (end < least && same(was.at(-1 - end)!, now.at(-1 - end)!)) end++;
  // At most one changed where it stands, as by typing.
  if (!more && top + end >= least - 1) return now.map((one, i) => (alike(one, was[i]!) ? i : undefined));
  if (appended && more > 0 && top === was.length) return now.map((_, i) => (i < top ? i : undefined));
  // Only added or only removed. Those counted both from the top and from the end are alike: any of them may be the new or the removed one.
  if (top + end >= least) return now.map((_, i) => (i < least - end ? i : i >= now.length - least + top ? i - more : undefined));
  const only = (all: readonly T[], one: T) => {
    const at = all.flatMap((other, i) => (same(other, one) ? i : []));
    return at.length === 1 ? at[0] : undefined;
  };
  // Two moves can swap identical rows even at an unchanged end. Require a change in what the list contains.
  const count = (all: readonly T[], one: T) => all.filter((other) => same(other, one)).length;
  const changed = more !== 0 || was.some((one) => count(was, one) !== count(now, one));
  // Keep the order only if every copy lies in the same unchanged prefix or suffix.
  return now.map((one, i) => {
    const matches = (other: T) => same(other, one);
    if (changed && i < top && !was.slice(top).some(matches) && !now.slice(top).some(matches)) return i;
    if (changed && i >= now.length - end && !was.slice(0, -end).some(matches) && !now.slice(0, -end).some(matches)) return i - more;
    return only(now, one) === undefined ? undefined : only(was, one);
  });
}
