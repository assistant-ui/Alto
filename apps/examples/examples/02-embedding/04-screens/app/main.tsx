import { createRoot } from "react-dom/client";
import { openMail } from "./open";

const root = createRoot(document.getElementById("root")!);
root.render(
  <p role="status" className="p-4">
    Opening Mail…
  </p>,
);
openMail().then(
  (page) => root.render(page),
  () =>
    root.render(
      <p role="alert" className="p-4">
        Couldn’t open this screen. Choose EmailList or Compose and check its input.
      </p>,
    ),
);
