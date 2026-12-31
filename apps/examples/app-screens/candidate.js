import { alto } from "@alto-os/sdk";
import { openPeople } from "./screen.js";

const record = document.querySelector("main > div");
const button = document.querySelector("button");
button?.remove();
let current = 0;

// A new id replaces the whole record, even if a read or write is still in flight.
alto.onData(async data => {
  const turn = ++current;
  button?.remove();
  if (typeof data?.id !== "string") {
    record.textContent = "Not found";
    return;
  }
  record.textContent = "Loading…";
  try {
    const worker = await openPeople();
    if (turn !== current) return;
    if (!worker) {
      record.textContent = "Open " + document.title + " in its own tab once to set up its file.";
      return;
    }
    const person = await worker.call("candidate", data.id);
    if (turn !== current) return;
    if (!person) {
      record.textContent = "Not found";
      return;
    }
    const show = step => { record.textContent = [person.name, person.role, step].join(" · "); };
    show(person.step);
    if (!button || person.step === "interview") return;
    button.disabled = false;
    record.after(button);
    button.onclick = async () => {
      if (turn !== current) return;
      button.disabled = true;
      try {
        const result = await worker.call("interview", person.id);
        if (turn !== current) return;
        show(result.step);
        button.remove();
        alto.answer(result);
      } catch {
        if (turn !== current) return;
        record.textContent = "Couldn’t update " + person.name + ".";
        button.disabled = false;
      }
    };
  } catch {
    if (turn === current) record.textContent = "Couldn’t load the candidate.";
  }
});
