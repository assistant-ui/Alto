import { alto } from "@alto-os/sdk";
import { openPeople } from "./screen.js";

const record = document.querySelector("main > div");
const button = document.querySelector("button");

alto.card({
  // While the card is open: read the person from this app's own file, now and every few seconds.
  live(entry, show) {
    const read = async () => {
      try {
        const worker = await openPeople();
        if (worker) show(await worker.call("candidate", entry?.id));
        else record.textContent = "Open " + document.title + " in its own tab once to set up its file.";
      } catch {
        record.textContent = "Couldn’t load the candidate.";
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
      try {
        const worker = await openPeople();
        alto.card.answer(await worker.call("interview", person.id, card?.id));
      } catch {
        record.textContent = "Couldn’t update " + person.name + ".";
      }
      button.disabled = false;
    };
  },
});
