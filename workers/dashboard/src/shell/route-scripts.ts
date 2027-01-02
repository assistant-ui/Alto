// The entry starts with enough to launch a frame synchronously on pointerdown. Warm the
// other route (file links and file lists, or Home) only after the first one has drawn.
const first = typeof window === "undefined" ? undefined : window.altoFirstRoute;
let drawn: (() => void) | undefined;
export const afterPicture = new Promise<void>((resolve) => {
  if (!first) return resolve();
  // An address may open a question or stop at an error without ever drawing a frame.
  const timer = setTimeout(resolve, 10_000);
  drawn = () => {
    clearTimeout(timer);
    resolve();
  };
});

// Leave a first press (and the file preload) ahead of menus, Search and the sign-out sheets.
export const quiet = first === "home" ? afterPicture.then(() => new Promise<void>((done) => setTimeout(done, 1500))) : afterPicture;

const warming = new Set<HTMLLinkElement>();

// A script preload and its module request must have matching destinations and credentials.
// Let the module consume the in-flight preload with a high priority hint on a press.
function consume(link: HTMLLinkElement) {
  warming.delete(link);
  link.onload = null;
  link.rel = "modulepreload";
}

function preload(route: "home" | "file", priority: "low" | "high") {
  const paths = document.querySelector<HTMLMetaElement>(`meta[name="alto-${route}-scripts"]`)?.content;
  if (!paths) return;
  for (const href of paths.split(" ")) {
    if (document.querySelector(`link[href="${href}"]`)) continue;
    const link = document.createElement("link");
    link.crossOrigin = "";
    link.fetchPriority = priority;
    link.href = href;
    if (route === "file" && priority === "low") {
      link.rel = "preload";
      link.as = "script";
      warming.add(link);
      link.onload = () => consume(link);
      link.onerror = () => {
        warming.delete(link);
        link.remove();
      };
    } else link.rel = "modulepreload";
    document.head.append(link);
  }
}

let pressed = false;
export function filePressed() {
  if (first !== "home" || pressed) return;
  pressed = true;
  for (const link of warming) {
    link.fetchPriority = "high";
    consume(link);
  }
  preload("file", "high");
}

export function firstPicture(route: "home" | "file") {
  if (!drawn) return;
  const done = drawn;
  drawn = undefined;
  requestAnimationFrame(() => setTimeout(() => {
    if (first === route && !pressed) preload(route === "home" ? "file" : "home", "low");
    done();
  }));
}
