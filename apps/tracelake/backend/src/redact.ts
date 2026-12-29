// What a viewer reads of a session: the raw files with secrets and personal details taken out, by TraceHub's rules
// (apps/tracehub/upstream, the ones a trace on a pull request is shown under): tokens, keys, passwords, cookies,
// emails, phone numbers, street addresses, home folders. Each becomes a placeholder that says what it was
// ([secret:github-token]). Done as the file is read, in the LiveWorker, so the stored files stay the agents' own
// bytes, the owner and editors still read them unchanged, and a better rule needs no re-import. The rules are
// patterns: they miss a secret that looks like nothing, and everything else the agents saw (prompts, code, tool
// output) is shown.
import { Decompress, decompress } from "fzstd";
import { redactText, redactValue } from "../../../tracehub/upstream/src/redact/redact.ts";

const RULES = { homePaths: true };
/** The most raw bytes of a file that isn't a log (read whole, not line by line) a viewer is shown. */
const MAX_WHOLE = 16 * 1024 * 1024;

/** Every string in a JSON value, redacted. */
export const redacted = <T>(value: T): T => redactValue(value, RULES).value;

/** JSON text redacted value by value, so it stays JSON; any other text as it is written. */
function redactedText(text: string): string {
  if (!text.trim()) return text;
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return redactText(text, RULES).text;
  }
  return JSON.stringify(redacted(value));
}

/**
 * A raw file's text for a viewer, from its blob's zstd frames. A log (.jsonl) is read a line at a time, so one of any
 * size passes through in the room of its longest line; any other file whole, since a secret can span its lines (a PEM
 * block), and one over MAX_WHOLE is left out, with a line that says so.
 */
export function redactedFile(path: string, size: number, body: ReadableStream<Uint8Array>): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  if (!path.endsWith(".jsonl")) {
    return new ReadableStream({
      async start(controller) {
        if (size > MAX_WHOLE) controller.enqueue(encoder.encode(`[left out for viewers: over ${MAX_WHOLE / 1024 / 1024} MB]`));
        else controller.enqueue(encoder.encode(redactedText(new TextDecoder().decode(decompress(new Uint8Array(await new Response(body).arrayBuffer()))))));
        controller.close();
      },
    });
  }
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let chunks: Uint8Array[] = [];
  const unzstd = new Decompress((chunk) => chunks.push(chunk));
  let rest = "";
  return new ReadableStream({
    // One read of the blob a pull, until it gives a whole line: the reader's pace is the blob's.
    async pull(controller) {
      for (;;) {
        const { done, value } = await reader.read();
        unzstd.push(value ?? new Uint8Array(0), done);
        for (const chunk of chunks) rest += decoder.decode(chunk, { stream: true });
        chunks = [];
        const end = done ? rest.length : rest.lastIndexOf("\n") + 1;
        const lines = rest.slice(0, end);
        rest = rest.slice(end);
        if (lines) controller.enqueue(encoder.encode(lines.split("\n").map(redactedText).join("\n")));
        if (done) return controller.close();
        if (lines) return;
      }
    },
    cancel: (reason) => reader.cancel(reason),
  });
}
