import "alto-ui/kit.css";
import { alto } from "@alto-os/sdk";

const record = document.querySelector("p");
const interview = document.querySelector("button");
interview?.remove();
let current = 0;

alto.onData(async data => {
  const turn = ++current;
  interview?.remove();
  if (typeof data?.id !== "string") {
    record.textContent = "Not found";
    return;
  }
  record.textContent = "Loading…";
  try {
    const file = await alto.liveFile();
    if (turn !== current) return;
    if (!file?.actor) {
      record.textContent = "Open " + document.title + " in its own tab once to set up its file.";
      return;
    }
    const worker = await alto.liveWorkers.open(file.actor);
    if (turn !== current) return;
    const person = await worker.call("candidate", data.id);
    if (turn !== current) return;
    if (!person) {
      record.textContent = "Not found";
      return;
    }
    record.textContent = [person.name, person.role, person.step].join(" · ");
    if (!interview || person.step === "interview") return;
    interview.disabled = false;
    record.after(interview);
    interview.onclick = async () => {
      if (turn !== current) return;
      interview.disabled = true;
      try {
        const result = await worker.call("interview", person.id);
        if (turn !== current) return;
        record.textContent = [person.name, person.role, result.step].join(" · ");
        interview.remove();
        alto.answer({ ...result, says: "Interview: " + person.name });
      } catch {
        if (turn !== current) return;
        record.textContent = "Couldn’t update " + person.name + ".";
        interview.disabled = false;
      }
    };
  } catch {
    if (turn === current) record.textContent = "Couldn’t load the candidate.";
  }
});
