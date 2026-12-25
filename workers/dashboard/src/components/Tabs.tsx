import { useId, type ReactNode } from "react";

type TabsProps<T extends string> = {
  label: string;
  items: readonly { value: T; label: ReactNode }[];
  value: T;
  onChange: (value: T) => void;
  className?: string;
  /** The panel's own classes. */
  panelClass?: string;
  actions?: ReactNode;
  children: ReactNode;
};

/** Pill tabs above a list or grid. Moving focus with the arrow keys selects the tab. */
export function Tabs<T extends string>({ label, items, value, onChange, className = "", panelClass, actions, children }: TabsProps<T>) {
  const id = useId();
  return (
    <>
      <div className={`tabs-row flex items-center gap-1 justify-between ${className}`.trim()}>
        <div className="tabs flex items-center gap-1 [&_[role='tab']]:flex-none [&_[role='tab']]:h-9 [&_[role='tab']]:py-0 [&_[role='tab']]:px-4.5 [&_[role='tab']]:border-none [&_[role='tab']]:rounded-full [&_[role='tab']]:bg-transparent [&_[role='tab']]:text-ink-subtle [&_[role='tab']]:text-ui [&_[role='tab']]:leading-ui [&_[role='tab']]:font-normal [&_[role='tab']]:whitespace-nowrap [&_[role='tab']:hover]:text-ink [&_[role='tab'][aria-selected='true']]:text-ink [&_[role='tab'][aria-selected='true']]:bg-selected [&_[role='tab'][aria-selected='true']]:font-book [&_[role='tab']:focus-visible]:[outline:2px_solid_var(--ring)] [&_[role='tab']:focus-visible]:outline-offset-2" role="tablist" aria-label={label}>
          {items.map((item, index) => (
            <button
              key={item.value}
              type="button"
              role="tab"
              id={`${id}-${item.value}`}
              aria-selected={item.value === value}
              aria-controls={id}
              tabIndex={item.value === value ? 0 : -1}
              onClick={() => onChange(item.value)}
              onKeyDown={(e) => {
                let next: number;
                switch (e.key) {
                  case "ArrowLeft": next = (index + items.length - 1) % items.length; break;
                  case "ArrowRight": next = (index + 1) % items.length; break;
                  case "Home": next = 0; break;
                  case "End": next = items.length - 1; break;
                  default: return;
                }
                e.preventDefault();
                const target = items[next].value;
                document.getElementById(`${id}-${target}`)?.focus();
                onChange(target);
              }}
            >
              {/* Over a hidden copy at the selected weight, so a tab is as wide selected as not and its neighbors stay put. */}
              <span className="tab-label inline-grid justify-items-center [&>*]:[grid-area:1_/_1]">
                <span>{item.label}</span>
                <span className="tab-label-sizer font-book invisible" aria-hidden>
                  {item.label}
                </span>
              </span>
            </button>
          ))}
        </div>
        {actions}
      </div>
      <div id={id} className={panelClass} role="tabpanel" aria-labelledby={`${id}-${value}`}>
        {children}
      </div>
    </>
  );
}
