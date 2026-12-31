import "alto-ui/kit.css";
import { alto } from "@alto-os/sdk";

export async function openPeople() {
  const file = await alto.liveFile();
  if (file?.actor) return alto.liveWorkers.open(file.actor);
}
