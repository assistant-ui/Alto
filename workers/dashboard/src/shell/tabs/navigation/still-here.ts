/**
 * Whether the person is still where they were as this was called, for what goes somewhere once an answer comes: it never
 * goes over a person who went elsewhere meanwhile. `part`: "pathname" where the query may change under them (`side`, as a window opens beside the page).
 */
export function stillHere(part: "href" | "pathname" = "href"): () => boolean {
  const at = window.location[part];
  return () => window.location[part] === at;
}
