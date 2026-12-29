import { Field as Root, FieldDescription, FieldLabel } from "@ui-sdk/react/field";
import type { ReactNode } from "react";
import { Named } from "./field";
import "./settings.css";

/** A page of settings: its name, a line on what they are for, and `SettingsSection`s. In a `Panel` the sections go without it. */
export const Settings = ({ name, about, children }: { name: string; about?: string; children: ReactNode }) => (
  <div className="settings">
    <header>
      <h2>{name}</h2>
      {about && <p>{about}</p>}
    </header>
    {children}
  </div>
);

/** Settings that belong together: `SettingsRow`s with a line between them, or anything else as it is. `name`: over them. */
export const SettingsSection = ({ name, children }: { name?: string; children: ReactNode }) => (
  <section className="settings-section" aria-label={name}>
    {name && <h3>{name}</h3>}
    <div>{children}</div>
  </section>
);

/** One setting: its name, `about` it where the name doesn't say enough, and at the other end the control that changes it, which needs no `label`. It is found by its name as `data-setting`. */
export const SettingsRow = ({ label, about, children }: { label: string; about?: ReactNode; children: ReactNode }) => (
  <Named value={label}>
    <Root className="settings-row" data-setting={label}>
      <div>
        <FieldLabel>{label}</FieldLabel>
        {about && <FieldDescription render={<p />}>{about}</FieldDescription>}
      </div>
      <div>{children}</div>
    </Root>
  </Named>
);
