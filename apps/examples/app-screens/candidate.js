import { onRecord } from "./screen.js";

onRecord("candidate", (record, person) => {
  record.textContent = [person.name, person.role, person.step].join(" · ");
  if (person.step !== "interview") return { method: "interview", says: "Interview: " + person.name };
});
