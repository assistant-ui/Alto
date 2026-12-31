import { alto } from "@alto-os/sdk";
import { openPeople } from "./screen.js";

const record = document.querySelector("main > div");
// Each has its own writer: the read below, and the press.
const [readError, pressError] = document.querySelectorAll("p");
const button = document.querySelector("button");

alto.card({
  // While the card is open: read the person from this app's own file, now and every few seconds.
  live(entry, show) {
    const read = async () => {
      try {
        const worker = await openPeople();
        if (worker) show(await worker.call("candidate", entry?.id));
        readError.textContent = worker ? "" : "Open " + document.title + " in its own tab once to set up its file.";
      } catch {
        readError.textContent = "Couldn’t load the candidate.";
      }
    };
    const timer = setInterval(read, 3000);
    void read();
    return () => clearInterval(timer);
  },
  draw({ shown: person, answer, frozen, card }) {
    record.textContent = person ? [person.name, person.role, person.step, answer && "Answered: " + answer.step].filter(Boolean).join(" · ") : "Not found";
    if (!button) return;
    button.parentElement.hidden = frozen || !person;
    button.onclick = async () => {
      button.disabled = true;
      pressError.textContent = "";
      try {
        const worker = await openPeople();
        const result = await worker.call("interview", person.id, card?.id);
        if (!alto.card.answer(result)) pressError.textContent = "Press again to send the answer.";
      } catch {
        pressError.textContent = "Couldn’t update " + person.name + ".";
      }
      button.disabled = false;
    };
  },
});
