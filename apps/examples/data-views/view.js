import "alto-ui/kit.css";
import { alto } from "@alto-os/sdk";

export async function openPeople() {
  const file = await alto.liveFile();
  if (file?.actor) return alto.liveWorkers.open(file.actor);
}

// A new id replaces the whole record, even if a read or write is still in flight.
export function onRecord(method, render) {
  const record = document.querySelector("main > div");
  const button = document.querySelector("button");
  button?.remove();
  let current = 0;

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
      const item = await worker.call(method, data.id);
      if (turn !== current) return;
      if (!item) {
        record.textContent = "Not found";
        return;
      }
      const action = render(record, item);
      if (!button || !action) return;
      button.disabled = false;
      record.after(button);
      button.onclick = async () => {
        if (turn !== current) return;
        button.disabled = true;
        try {
          const result = await worker.call(action.method, item.id);
          if (turn !== current) return;
          render(record, { ...item, ...result });
          button.remove();
          alto.answer({ ...result, says: action.says });
        } catch {
          if (turn !== current) return;
          record.textContent = "Couldn’t update " + (item.name ?? item.title) + ".";
          button.disabled = false;
        }
      };
    } catch {
      if (turn === current) record.textContent = "Couldn’t load the " + method + ".";
    }
  });
}
