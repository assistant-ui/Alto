// A route handler takes a web Request and returns a Response, so it runs wherever the app does: in the appOS cloud,
// or, embedded on a site like this one, in the app's own page.
export function GET(request: Request) {
  const name = new URL(request.url).searchParams.get("name") || "there";
  return Response.json({ greeting: `Hello, ${name}! Answered at ${new Date().toLocaleTimeString()} by a route handler.` });
}
