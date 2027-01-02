import { Field as Root, FieldDescription, FieldError, FieldGroup, FieldLabel, FieldLegend, FieldSet as SetRoot, useFieldControl } from "@ui-sdk/react/field";
import { Label as LabelRoot } from "@ui-sdk/react/label";
import { createContext, useContext, type ReactNode } from "react";
import { tooLong } from "../text/too-long";
import { ErrorShake } from "./motion";
import "./field.css";

export const Named = createContext("");

/** What names a control: its own label, or that of the Field it is in. */
export const useName = (label?: string) => label ?? useContext(Named);

/** A control's own props, with what ties it to the Field it is in. */
export function useInField<P extends object>(props: P): P {
  const field = useFieldControl();
  return field ? (field.props(props as Record<string, unknown>) as P) : props;
}

/**
 * A name over a control, which a press on it goes to, and under it a hint or, in its place, an `error`, which shakes it (`tries`
 * goes up with each try, so the same error shakes again). The control inside needs no `label`. `optional` says so beside the name.
 */
export function Field({ label, hint, error, tries, optional, disabled, name, children }: { label: string; hint?: ReactNode; error?: string; tries?: number; optional?: boolean; disabled?: boolean; name?: string; children: ReactNode }) {
  return (
    <Named value={label}>
      <Root className="field-named" invalid={error ? true : undefined} disabled={disabled} name={name}>
        <div className="field-name">
          <FieldLabel>{label}</FieldLabel>
          {optional && <span>Optional</span>}
        </div>
        <ErrorShake error={error} tries={tries} said={<FieldError key={error} match render={<p />}>{error}</FieldError>}>
          {children}
        </ErrorShake>
        {hint && !error && <FieldDescription render={<p />}>{hint}</FieldDescription>}
      </Root>
    </Named>
  );
}

type Limit = { length: number; most?: number; to?: string; className?: string };

/** A custom field and its controls, followed by the same warning as TextField. Count and hold submission as the host does. */
export function LimitedField({ children, ...limit }: Limit & { children: ReactNode }) {
  return <>{children}<TooLong {...limit} /></>;
}

/** The line under a field whose words are too many to be sent (alto-ui/too-long), only then: the field takes them all, with no `maxLength`, and what sends or saves them waits. `length`: how many there are, as their host counts. `to`: what waits. */
export function TooLong({ length, most, to, className = "too-long" }: Limit) {
  const said = tooLong(length, most, to);
  return said ? <p className={className} role="status">{said}</p> : null;
}

/** Fields that belong together, under a name of their own. `disabled`: none of them can be changed. */
export function FieldSet({ legend, about, disabled, children }: { legend: string; about?: ReactNode; disabled?: boolean; children: ReactNode }) {
  return (
    <SetRoot className="field-set" disabled={disabled}>
      <FieldLegend>{legend}</FieldLegend>
      {about && <FieldDescription render={<p />}>{about}</FieldDescription>}
      <FieldGroup className="field-group">{children}</FieldGroup>
    </SetRoot>
  );
}

/** Words that name a control and press it: around a `Switch` or a `Checkbox`, which then need no `label`, or beside any control whose id is `htmlFor`. `hint`: quieter words after them. */
export function Label({ htmlFor, hint, children }: { htmlFor?: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <LabelRoot className="label" htmlFor={htmlFor}>
      {children}
      {hint && <span className="label-hint">{hint}</span>}
    </LabelRoot>
  );
}
