// The Home the build drew into the page (src/first-home.tsx), until the shell's own is there: the same picture, so
// nothing moves as it goes. What was pressed on it opens then, and the keyboard stays where it was.

/** The shell's own of a button or a link on the page's Home: the one of the same name. */
const nameOf = (el: Element) => el.getAttribute("aria-label") ?? el.textContent;
const same = (el: Element) => [...document.querySelectorAll<HTMLElement>(`#root ${el.tagName}`)].find((own) => nameOf(own) === nameOf(el));

const DRAWN_MS = 1_000;
let going = false;
/** Home is drawn, or won't be: the page's own goes, once Home under it has its icons. */
export function showHome(): void {
  const first = document.getElementById("first");
  if (!first || going) return;
  going = true;
  const pictures = [...document.querySelectorAll<HTMLImageElement>("#root .home-grid img")].map((img) => img.decode().catch(() => {}));
  const frame = () => new Promise(requestAnimationFrame);
  const drawn = Promise.all(pictures).then(frame).then(frame);
  void Promise.race([drawn, new Promise((r) => setTimeout(r, DRAWN_MS))]).then(() => {
    const pressed = first.querySelector("[aria-busy]");
    const stood = first.contains(document.activeElement) ? document.activeElement! : undefined;
    first.remove();
    performance.mark("alto:home-handoff");
    if (stood) same(stood)?.focus({ preventScroll: true });
    if (pressed) same(pressed)?.click();
  });
}
