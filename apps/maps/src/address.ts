// A module of its own: search (in the page's first chunk) and the place panel (in its own) both write addresses.
/** A street address in one line, as far as Photon knows it. */
export function addressOf(p: { street?: string; housenumber?: string; city?: string; postcode?: string }): string {
  const street = p.street && [p.housenumber, p.street].filter(Boolean).join(" ");
  return [street, p.city].filter(Boolean).join(", ");
}
