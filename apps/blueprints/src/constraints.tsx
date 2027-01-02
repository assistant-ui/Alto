// A blueprint's constraints section and inline rule editor: hard rules that only the owner makes, changes, or removes.
import { Button, confirm, Textarea } from "alto-ui";
import { errorText } from "alto-ui/error-text";
import { ErrorLine } from "alto-ui/kit/error-line";
import { commitFirst, composing, escapes } from "alto-ui/keys";
import { MAX_RULE } from "../shared/limits";
import { inline } from "./markdown";
import { isOwner, post } from "./page";
import { blueprintShown, type BlueprintShown, type Rule } from "./routes";
import { TooLong } from "./too-long";
import { discard, patch, refresh, saving, sending, sent, setShown, typed, unsaved } from "./state";

/** The field's constraint made, changed or removed, at once; then the blueprint read again. */
async function saveRule(s: BlueprintShown, remove?: boolean) {
  const { id } = s.page;
  const rule: Rule = { ...s.rule!, remove, sent: Date.now(), failed: undefined };
  const here = saving(s.page);
  sending(rule);
  patch({ busy: true, failed: undefined, rule });
  const failed = await post("/constraints", { blueprint: id, ...(rule.id === undefined ? { attempt: rule.attempt ?? rule.key } : { id: rule.id, was: rule.was }), ...(remove ? { remove } : { text: rule.text.trim() }) }).then(() => undefined, errorText);
  const left = sent(id, rule, failed);
  // Changed meanwhile: read again, the words typed kept, now against the rule as it is, or as a new one once it is gone.
  const fresh = here() && (await blueprintShown(id).catch(() => undefined));
  const now = here();
  if (!now) return;
  // The field is this one's still, or you cancelled it and maybe began another.
  let field = now.rule;
  if (field?.key === rule.key) {
    field = left;
    if (field && fresh && rule.id !== undefined) {
      const c = fresh.page.constraints.find((one) => one.id === rule.id);
      if (c) field = { ...field, was: c.text };
      else field = remove ? undefined : { key: crypto.randomUUID(), text: rule.text, sent: rule.sent, failed: "This constraint was removed. Add it to keep yours as a new one." };
    }
    // In the field as it is kept now: what stands there under the key it went out with may be another window's. That window
    // may have taken this one out of what is kept, too: it is kept again.
    setShown({ ...now, rule: left });
    patch({ rule: field });
  }
  setShown({ ...(fresh ?? now), busy: false, rule: field });
  if (!fresh) refresh();
}

function RuleForm({ s }: { s: BlueprintShown }) {
  const rule = s.rule!;
  const ready = !s.busy && !!rule.text.trim() && rule.text.trim().length <= MAX_RULE;
  const label = "One hard rule, in a line. Only you make one.";
  return (
    <form
      className="flex flex-col gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        if (ready) void saveRule(s);
      }}
    >
      <Textarea
        autoFocus
        aria-label={label}
        placeholder={label}
        rows={2}
        className="max-h-[40dvh]"
        value={rule.text}
        readOnly={s.busy}
        onChange={(e) => patch({ rule: typed(rule, e.target.value.replace(/\n/g, " ")) })}
        onKeyDown={(e) => {
          if (composing(e)) return;
          if (escapes(e)) patch({ rule: undefined, failed: undefined });
          if (e.key === "Enter" && !commitFirst(e)) {
            e.preventDefault();
            e.currentTarget.form?.requestSubmit();
          }
        }}
      />
      <TooLong text={rule.text} most={MAX_RULE} />
      {(s.failed ?? rule.failed) && <ErrorLine className="text-sm">{s.failed ?? rule.failed}</ErrorLine>}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={!ready} className="max-sm:flex-1">
          {s.busy ? "Saving" : rule.id === undefined ? "Add" : "Save"}
        </Button>
        {rule.id !== undefined && (
          <Button type="button" variant="destructive" disabled={s.busy} className="max-sm:flex-1" onClick={async () => (await confirm({ title: "Remove this constraint?", text: "Agents stop following it, and it can't be brought back.", action: "Remove" })) && void saveRule(s, true)}>
            Remove
          </Button>
        )}
        <Button type="button" variant="outline" className="max-sm:flex-1" onClick={() => patch({ rule: undefined, failed: undefined })}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

/** A blueprint's constraints, over its text: its hard rules, which only you make, change or remove. */
export function Constraints({ s }: { s: BlueprintShown }) {
  const { page, rule } = s;
  const owner = isOwner();
  return (
    <section className="mb-7" aria-label="Constraints">
      <h2 className="mb-1.5 text-meta font-medium text-muted-foreground">Constraints</h2>
      <ul className="space-y-2">
        {page.constraints.map((c) =>
          rule?.id === c.id ? (
            <li key={c.id}>
              <RuleForm s={s} />
            </li>
          ) : (
            <li key={c.id} className="flex items-start justify-between gap-3 border-l-2 border-brand/60 pl-3">
              <span className="text-message">{inline(c.text)}</span>
              {!rule && owner && (
                <Button variant="ghost" size="sm" className="-my-0.5 text-muted-foreground" onClick={() => patch({ rule: { key: crypto.randomUUID(), id: c.id, text: c.text, was: c.text }, failed: undefined })}>
                  Change
                </Button>
              )}
            </li>
          ),
        )}
        {rule && !page.constraints.some((c) => c.id === rule.id) && (
          <li>
            <RuleForm s={s} />
          </li>
        )}
        {unsaved(s).map((lost) => (
          <li key={lost.key} className="border-l-2 border-destructive/60 pl-3">
            <span className="text-message">{inline(lost.text)}</span>
            <ErrorLine className="text-sm">
              {lost.failed === undefined ? `No answer came, so it isn't known whether this constraint was ${lost.remove ? "removed" : "saved"}.` : `This constraint wasn't ${lost.remove ? "removed" : "saved"}. ${lost.failed}`}
            </ErrorLine>
            <div className="-ml-2.5 flex">
              {!rule && (
                <Button variant="ghost" size="sm" className="text-muted-foreground" onClick={() => patch({ rule: lost, failed: undefined })}>
                  Try again
                </Button>
              )}
              <Button variant="ghost" size="sm" className="text-muted-foreground" onClick={() => discard(page.id, lost)}>
                Discard
              </Button>
            </div>
          </li>
        ))}
      </ul>
      {!rule && owner && (
        <Button variant="ghost" size="sm" className="mt-1 -ml-2.5 text-muted-foreground" onClick={() => patch({ rule: { key: crypto.randomUUID(), text: "" }, failed: undefined })}>
          Add a constraint
        </Button>
      )}
    </section>
  );
}
