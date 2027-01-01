import { ChoiceField, NumberField, useDraft } from "alto-ui/kit";
import { MAX_ITEMS, MAX_PROMPT, type Shortcut, type Step } from "../shared/model";
import { actions } from "./actions";

export type Change = (values: Partial<Shortcut>) => void;
/** What is being typed: `type` shows it at once, for Run and Export too, and `save`, which the kit's useDraft times, sends it. */
/** `taken`: how often the note's typed words were given up for the saved ones. */
export type Typing = { type: Change; save: (leaving?: boolean) => Promise<boolean>; taken: number };
export type Editor = { shortcut: Shortcut; editable: boolean; change: Change; typing: Typing };

export function Choice<T extends string>({
  label,
  value,
  options,
  change,
  editable,
}: {
  label: string;
  value: T;
  options: Record<T, string>;
  change: (value: T) => void;
  editable: boolean;
}) {
  if (!editable) return <span className="hint">{options[value]}</span>;
  return (
    <ChoiceField label={label} value={value} options={(Object.keys(options) as T[]).map((key) => ({ value: key, label: options[key] }))} onChange={change} />
  );
}

export function Field({
  label,
  value,
  type,
  save,
  editable,
  placeholder = label,
  max = 200,
}: {
  label: string;
  value: string;
  type: (text: string) => void;
  save: Typing["save"];
  editable: boolean;
  placeholder?: string;
  max?: number;
}) {
  const draft = useDraft(value, (_, leaving) => save(leaving));
  return (
    <div className="field">
      <input
        aria-label={label}
        placeholder={placeholder}
        value={value}
        maxLength={max}
        readOnly={!editable}
        onBlur={draft.onBlur}
        onChange={(e) => {
          type(e.target.value);
          draft.onChange(e);
        }}
      />
    </div>
  );
}

export function Parameter({
  step,
  stepKey,
  change,
  type,
  save,
  editable,
}: {
  step: Step;
  stepKey: string;
  change: (step: Step) => void;
  type: (step: Step) => void;
  save: Typing["save"];
  editable: boolean;
}) {
  switch (step.kind) {
    case "split":
      return (
        <Choice
          key={stepKey}
          label="Split by"
          editable={editable}
          options={{ commas: "Commas & lines", lines: "New lines", semicolons: "Semicolons & lines" }}
          value={step.by}
          change={(by) => change({ ...step, by })}
        />
      );
    case "unique":
      return (
        <Choice
          key={stepKey}
          label="Compare items"
          editable={editable}
          options={{ ignore: "Ignore case", exact: "Match case" }}
          value={step.matchCase ? "exact" : "ignore"}
          change={(v) => change({ ...step, matchCase: v === "exact" })}
        />
      );
    case "sort":
      return (
        <Choice
          key={stepKey}
          label="Sort order"
          editable={editable}
          options={{ asc: "A to Z", desc: "Z to A" }}
          value={step.descending ? "desc" : "asc"}
          change={(v) => change({ ...step, descending: v === "desc" })}
        />
      );
    case "extract":
      return (
        <Choice
          key={stepKey}
          label="What to extract"
          editable={editable}
          options={{ emails: "Email addresses", tags: "#Tags", mentions: "@Mentions", numbers: "Numbers & prices" }}
          value={step.what}
          change={(what) => change({ ...step, what })}
        />
      );
    case "limit":
      return (
        <div className="panel-two">
          <Choice
            key={stepKey}
            label="Which items"
            editable={editable}
            options={{ first: "First", last: "Last" }}
            value={step.from}
            change={(from) => change({ ...step, from })}
          />
          {editable ? (
            <NumberField label="Number of items" min={1} max={MAX_ITEMS} value={step.count} onChange={(n) => change({ ...step, count: Math.round(n) })} />
          ) : (
            <span>{step.count}</span>
          )}
        </div>
      );
    case "filter":
      return (
        <div className="panel-two">
          <Choice
            key={stepKey}
            label="Keep or remove"
            editable={editable}
            options={{ keep: "Keep items with", remove: "Remove items with" }}
            value={step.keep ? "keep" : "remove"}
            change={(v) => change({ ...step, keep: v === "keep" })}
          />
          <Field label="Text to look for" editable={editable} value={step.text} save={save} type={(text) => type({ ...step, text })} />
        </div>
      );
    case "replace":
      return (
        <div className="panel-two">
          <Field label="Find" editable={editable} value={step.find} save={save} type={(find) => type({ ...step, find })} />
          <Field label="Replace with" editable={editable} value={step.with} save={save} type={(text) => type({ ...step, with: text })} />
        </div>
      );
    case "template":
      return (
        <>
          <Field label="Item format" editable={editable} value={step.text} save={save} type={(text) => type({ ...step, text })} />
          <p className="hint">
            Use {"{item}"} for the item, {"{n}"} for its number and {"{date}"} for today.
          </p>
        </>
      );
    case "ai":
      return (
        <>
          <Field
            label="Instruction for AI"
            placeholder="Group by supermarket aisle"
            editable={editable}
            max={MAX_PROMPT}
            value={step.prompt}
            save={save}
            type={(prompt) => type({ ...step, prompt })}
          />
          {/* The browser drops the rest of a longer paste without a word. */}
          {editable && step.prompt.length === MAX_PROMPT && (
            <p className="hint" role="status">
              An instruction holds {MAX_PROMPT} characters. Check that the end of yours is here.
            </p>
          )}
          <p className="hint">Sends the items at this step and your instruction to the AI model set up in Alto Settings when you run it.</p>
        </>
      );
    case "tasks":
    case "links":
    case "clean":
    case "count":
      return <span className="hint">{actions[step.kind].hint}</span>;
    default: {
      const _: never = step;
      return _;
    }
  }
}
