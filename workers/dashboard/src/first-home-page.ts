/**
 * Shows the Home the build drew into the page (scripts/build/first-home.ts), in this window's look. The page has this function
 * in it as it is written here, so it uses nothing but what it is handed. Only on a first visit: whoever was here before
 * may have arranged their Home, which only this browser knows, and the shell's scripts are here already.
 * `asked`: what Welcome over it keeps (welcome-page.ts), which says nothing of Home.
 */
export function showFirst(asked: string): void {
  const pictures = [...document.querySelectorAll<HTMLTemplateElement>("template[data-first]")];
  const root = document.getElementById("root")!;
  try {
    if (Object.keys(localStorage).some((key) => key !== asked && /^alto[:-]/.test(key))) return pictures.forEach((t) => t.remove());
  } catch {
    return;
  }
  const first = document.createElement("div");
  first.id = "first";
  const narrow = matchMedia("(max-width: 760px)");
  const draw = () => {
    const look = narrow.matches ? "phone" : "desk";
    first.replaceChildren(pictures.find((t) => t.dataset.first === look)!.content.cloneNode(true));
  };
  // A press waits for the shell, which opens it (shell/home/first-picture.ts): what was pressed last shows it meanwhile.
  first.addEventListener("click", (e) => {
    const on = (e.target as Element).closest<HTMLElement>("button, a");
    if (!on || e.metaKey || e.ctrlKey || e.shiftKey) return;
    e.preventDefault();
    first.querySelector("[aria-busy]")?.removeAttribute("aria-busy");
    on.setAttribute("aria-busy", "true");
  });
  root.before(first);
  draw();
  narrow.addEventListener("change", draw);
}
