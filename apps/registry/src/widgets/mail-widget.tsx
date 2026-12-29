// For the Mail app (apps/mail). `messages` are its MailSummary, as its host lists them.
import { ArrowRight01Icon, Mail01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useState } from "react";
import blossom from "../../../kit/src/examples/flowers/blossom.jpg";
import blue from "../../../kit/src/examples/flowers/blue.jpg";
import rooftops from "../../../kit/src/examples/places/rooftops.jpg";
import "./widget.css";
import "./mail-widget.css";

export type MailSummary = { id: string; from: string; subject: string; date?: string; snippet?: string; unread?: boolean };
const SAMPLE: MailSummary[] = [
  { id: "1", from: "Ana Sousa <ana@example.com>", subject: "The keys!", date: "9:42", snippet: "They're with the neighbor on the second floor. She's home until six, and she'd love to meet you.", unread: true },
  { id: "2", from: "Harbor Books", subject: "Your order is ready", date: "8:15", snippet: "Two books are waiting for you at the counter. We keep them for ten days.", unread: true },
  { id: "3", from: "Ben Okafor <ben@example.com>", subject: "Photos from Sunday", date: "Yesterday", snippet: "Forty of them, and you blink in only six. The one by the water is my favorite.", unread: true },
];
/** A stamp for each sender, always the same one. */
const STAMPS = [blossom, rooftops, blue];
const stampOf = (from: string) => STAMPS[[...from].reduce((sum, letter) => sum + letter.charCodeAt(0), 0) % STAMPS.length]!;
const nameOf = (from: string) => from.replace(/<.*>/, "").replaceAll('"', "").trim() || from;

export default function MailWidget({ messages = SAMPLE, onOpen }: { messages?: MailSummary[]; onOpen?: (message: MailSummary) => void }) {
  const fresh = messages.filter((one) => one.unread);
  const [at, setAt] = useState(0);
  const one = fresh[at % (fresh.length || 1)];
  if (!one)
    return (
      <div className="widget is-card mail-widget mail-widget-none">
        <HugeiconsIcon icon={Mail01Icon} size={22} />
        <p>No new mail</p>
      </div>
    );
  return (
    <div className="widget is-card mail-widget">
      <button key={one.id} type="button" className="mail-widget-letter" onClick={() => onOpen?.(one)}>
        <span>
          <small>{nameOf(one.from)}</small>
          <strong>{one.subject}</strong>
        </span>
        <i aria-hidden>
          <span>
            <img src={stampOf(one.from)} alt="" />
          </span>
        </i>
        <p>{one.snippet}</p>
      </button>
      <footer>
        <small>
          {one.date}
          {fresh.length > 1 && `${one.date ? ", " : ""}${(at % fresh.length) + 1} of ${fresh.length} new`}
        </small>
        {fresh.length > 1 && (
          <button type="button" aria-label="Next letter" title="Next letter" onClick={() => setAt(at + 1)}>
            <HugeiconsIcon icon={ArrowRight01Icon} size={18} />
          </button>
        )}
      </footer>
    </div>
  );
}
