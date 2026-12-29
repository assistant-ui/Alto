import { FileInput } from "alto-ui/kit";
import { useEffect, useState } from "react";
import { useSeen } from "../seen";

export default function Attach() {
  const [files, setFiles] = useState(() => [
    new File(["Notes from the first call."], "first-call.txt", { type: "text/plain" }),
    new File([new Uint8Array(184_000)], "floor-plan.pdf", { type: "application/pdf" }),
    new File([new Uint8Array(920_000)], "quotes.csv", { type: "text/csv" }),
  ]);
  const [sent, setSent] = useState(() => new Map<File, number | "failed">([[files[0]!, 1], [files[1]!, 0.3], [files[2]!, "failed"]]));
  const [node, seen] = useSeen();
  // In an app, how much of each has gone up.
  useEffect(() => {
    if (!seen) return;
    const timer = setInterval(
      () =>
        setSent((was) => {
          if (files.every((file) => was.get(file) === 1 || was.get(file) === "failed")) return was;
          return new Map(files.map((file) => [file, was.get(file) === "failed" ? "failed" : Math.min(1, ((was.get(file) as number) ?? 0) + Math.random() * 0.12)]));
        }),
      400,
    );
    return () => clearInterval(timer);
  }, [files, seen]);
  const [ticket, setTicket] = useState<File[]>([]);
  return (
    <div ref={node} style={{ display: "grid", gap: 20, width: "min(360px, 100%)" }}>
      <FileInput
        label="Attachments"
        multiple
        accept={["image/*", ".pdf", ".txt", ".csv"]}
        maxFiles={5}
        maxSize={5_000_000}
        hint="Pictures, PDFs and text up to 5 MB, five at most"
        value={files}
        progress={(file) => sent.get(file) ?? 0}
        onRetry={(file) => setSent(new Map(sent).set(file, 0))}
        onChange={setFiles}
      />
      <FileInput label="Ticket" button accept={[".pdf"]} action="Add a ticket" value={ticket} onChange={setTicket} />
    </div>
  );
}
