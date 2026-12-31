import { openPeople } from "./screen.js";

const list = document.querySelector("ul");
try {
  const worker = await openPeople();
  if (!worker) {
    list.textContent = "Sign in to open your file.";
  } else {
    const people = await worker.call("list");
    list.replaceChildren();
    for (const person of people) {
      const row = document.createElement("li");
      row.textContent = person.name + " · " + person.step;
      list.append(row);
    }
  }
} catch {
  list.textContent = "Couldn’t load the candidates.";
}
