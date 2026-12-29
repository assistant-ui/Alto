import type { ReactNode } from "react";
import "./mail-draft.css";

/** An email that is ready to go, to read before it does. `children`: its words, a `p` for each paragraph. */
export const MailDraft = ({ to, subject, onSend, children }: { to: string; subject: string; onSend: () => void; children: ReactNode }) => (
  <article className="mail-draft" aria-label={`Email to ${to}`}>
    <dl>
      <dt>To:</dt>
      <dd>{to}</dd>
      <dt>Subject:</dt>
      <dd>{subject}</dd>
    </dl>
    <div>{children}</div>
    <button type="button" className="solid-btn" onClick={onSend}>
      Send
    </button>
  </article>
);
