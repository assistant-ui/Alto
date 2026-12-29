// An app needs no framework: this one is a page and a script.
const main = document.createElement("main");
main.className = "mx-auto flex max-w-xl flex-col gap-4 px-5 py-6";
main.innerHTML = `
  <h1 class="text-xl font-semibold">No framework</h1>
  <p class="text-neutral-500 dark:text-neutral-400">A page and a few lines of TypeScript, embedded by a site that doesn't use React either.</p>
  <p id="status" class="rounded-xl border border-neutral-200 bg-neutral-100 px-3.5 py-3 dark:border-neutral-800 dark:bg-neutral-900"></p>
`;
document.getElementById("root")!.append(main);

const card = main.querySelector("#status")!;
const dark = matchMedia("(prefers-color-scheme: dark)");
const show = () => {
  card.textContent = `Running on ${location.host}, in ${dark.matches ? "dark" : "light"} mode.`;
};
show();
// The site's light or dark is this page's prefers-color-scheme, which fires "change" when the site switches.
dark.addEventListener("change", show);
