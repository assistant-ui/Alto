import { useId, type ReactNode } from "react";

type TabsProps<T extends string> = {
  label: string;
  items: readonly { value: T; label: ReactNode }[];
  value: T;
  onChange: (value: T) => void;
  className?: string;
  actions?: ReactNode;
  children: ReactNode;
};

/** Pill tabs above a list or grid. Moving focus with the arrow keys selects the tab. */
export function Tabs<T extends string>({ label, items, value, onChange, className = "", actions, children }: TabsProps<T>) {
  const id = useId();
  return (
    <>
      <div className={`tabs-row ${className}`.trim()}>
        <div className="tabs" role="tablist" aria-label={label}>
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
              <span className="tab-label">
                <span>{item.label}</span>
                <span className="tab-label-sizer" aria-hidden>
                  {item.label}
                </span>
              </span>
            </button>
          ))}
        </div>
        {actions}
      </div>
      <div id={id} role="tabpanel" aria-labelledby={`${id}-${value}`}>
        {children}
      </div>
    </>
  );
}
