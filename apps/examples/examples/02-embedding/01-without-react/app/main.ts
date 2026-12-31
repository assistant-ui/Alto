import { alto } from "@alto-os/sdk";

interface Candidate {
  name: string;
  weeks: number[];
}

const main = document.createElement("main");
main.className = "mx-auto flex max-w-xl flex-col gap-4 px-5 py-6";
main.innerHTML = `
  <h1 class="text-xl font-semibold">No framework</h1>
  <section aria-live="polite">
    <h2></h2>
    <ol></ol>
  </section>
  <p id="status" class="rounded-xl border border-neutral-200 bg-neutral-100 px-3.5 py-3 dark:border-neutral-800 dark:bg-neutral-900"></p>
`;
document.getElementById("root")!.append(main);

let draws = 0;
alto.onData<Candidate>((candidate) => {
  // Whoever embeds the app chooses the data.
  if (typeof candidate?.name !== "string" || !Array.isArray(candidate.weeks) || !candidate.weeks.every(Number.isFinite)) return;
  main.querySelector("h2")!.textContent = `${candidate.name} · Draw ${++draws}`;
  main.querySelector("ol")!.replaceChildren(...candidate.weeks.map((hours, i) => {
    const row = document.createElement("li");
    row.textContent = `Week ${i + 1} · ${hours} hours`;
    return row;
  }));
});

const card = main.querySelector("#status")!;
const dark = matchMedia("(prefers-color-scheme: dark)");
const show = () => {
  card.textContent = `Running on ${location.host}, in ${dark.matches ? "dark" : "light"} mode.`;
};
show();
// The site's light or dark is this page's prefers-color-scheme, which fires "change" when the site switches.
dark.addEventListener("change", show);
