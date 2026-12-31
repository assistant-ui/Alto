/** How long "Continue as guest" waits for its board, at most. */
export const GUEST_MS = 8_000;

/** What this browser answered to Welcome: "asked" while it waits for an answer, then "done". */
export const WELCOME_KEY = "alto:welcome";

/**
 * Opens Welcome over Home, or takes it out of the page, before the page is first painted. The page has this
 * function in it as it is written here, so it uses nothing but what it is handed. The Worker
 * sends it only to Home itself and a browser without a sign-in (the Worker's mayBeFirst). Of those it is for whoever has
 * nothing of Alto's here yet, or saw it and hasn't answered. Not for an installed Alto or Alto for Mac: they had it
 * from somewhere. Where storage is blocked nothing is known, and it shows each time.
 */
export function showWelcome(key: string, leavingMs: number, guestMs: number): void {
  const page = document.getElementById("welcome") as HTMLDialogElement;
  let known = "altoDesktop" in window || matchMedia("(display-mode: standalone)").matches || !!(navigator as Navigator & { standalone?: boolean }).standalone;
  try {
    const was = localStorage.getItem(key);
    known ||= was ? was !== "asked" : Object.keys(localStorage).some((k) => /^alto[:-]/.test(k));
    if (!known) localStorage.setItem(key, "asked");
  } catch {
    /* blocked */
  }
  if (known) return page.remove();
  const answered = () => {
    try {
      localStorage.setItem(key, "done");
    } catch {
      /* blocked */
    }
  };
  // As a guest: with its button, the X, Escape or a click beside it.
  page.addEventListener("close", () => {
    answered();
    page.remove();
  });
  // Its button opens a board, which is the shell's to do (welcome-guest.ts): a press waits for it, and shows it does. Without it, Home.
  const guest = page.querySelector<HTMLElement>("[data-guest]")!;
  guest.addEventListener("click", (e) => {
    e.preventDefault();
    if (guest.ariaBusy) return;
    guest.ariaBusy = "true";
    setTimeout(() => page.close(), guestMs);
  });
  page.querySelector("[data-close]")!.addEventListener("click", () => page.close());
  page.addEventListener("click", (e) => {
    const { left, right, top, bottom } = page.getBoundingClientRect();
    if (e.target === page && (e.clientX < left || e.clientX > right || e.clientY < top || e.clientY > bottom)) page.close();
  });
  // A file dragged in is for Home, which opens it.
  addEventListener("dragenter", (e) => void ((e as DragEvent).dataTransfer?.types.includes("Files") && page.open && page.close()), true);
  // One sign-in for a double tap (the sign-in's `leave`), until the page comes back or the way out was stopped.
  const signIn = page.querySelector<HTMLElement>("[data-sign-in]")!;
  signIn.addEventListener("click", (e) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey) return;
    if (signIn.ariaBusy) return e.preventDefault();
    signIn.ariaBusy = "true";
    setTimeout(() => signIn.removeAttribute("aria-busy"), leavingMs);
    answered();
  });
  addEventListener("pageshow", (e) => (e as PageTransitionEvent).persisted && signIn.removeAttribute("aria-busy"));
  // The video's player is the shell's: a press waits for it, and shows it does.
  const video = page.querySelector<HTMLElement>("[data-video]")!;
  video.addEventListener("click", () => void (video.ariaBusy = "true"));
  page.showModal();
  performance.mark("alto:welcome");
}
