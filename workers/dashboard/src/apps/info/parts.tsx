import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { IconButton } from "../../components/button";
import { RowChoice } from "../../components/choice-field";
import { SettingsRow, SettingsSection } from "alto-ui/kit/settings";
import { copyText } from "alto-ui/clipboard";
import { panelRows } from "../../shell/panels/page-panels";
import { Icon } from "../../components/icon";
import { Menu, MenuItem } from "../../components/menu";
import { appInfo, plainButtons } from "../../components/looks";

/** The page of what is known of an app: each part under its heading. */
export const aboutPage = "about grid grid-cols-[minmax(0,1fr)] gap-7 pt-1 px-1 pb-2 [&_p]:m-0 [&>section]:grid [&>section]:grid-cols-[minmax(0,1fr)] [&&.about]:[&_h4]:flex [&_h4]:items-center [&&.about]:[&_h4]:m-0 [&_h4]:pb-2.5 [&_h4]:[box-shadow:inset_0_-1px_var(--start-tile-2)] [&_h4]:text-[length:15px] [&_h4]:font-medium [&_h4]:leading-[20px] [&.about]:[&_h4>span]:ml-2 [&_h4>span]:text-ink-subtle [&_h4>span]:font-normal [&.about]:[&_h4>:is(small,_.about-pick)]:ml-auto [&_h4>:is(small,_.about-pick)]:text-[length:13px] [&_h4>:is(small,_.about-pick)]:font-normal [&_h4>button:not(.about-pick)]:grid [&_h4>button:not(.about-pick)]:place-items-center [&_h4>button:not(.about-pick)]:w-7 [&_h4>button:not(.about-pick)]:h-7 [&.about]:[&_h4>button:not(.about-pick)]:-my-1 [&.about]:[&_h4>button:not(.about-pick)]:-mr-1 [&.about]:[&_h4>button:not(.about-pick)]:ml-auto [&_h4>button:not(.about-pick)]:rounded-[50%] [&_h4>button:not(.about-pick)]:text-muted-foreground [&_h4>button:not(.about-pick)]:[transition:background-color_80ms_ease-out] [&_h4>button:not(.about-pick):is(:hover,_:focus-visible)]:bg-(color:--start-tile) motion-safe:[&_h4>button:not(.about-pick)[aria-busy='true']_svg]:[animation:update-check_900ms_linear_infinite] [&&.about.about]:[&_ul]:m-0 [&&.about]:[&_ul]:p-0 [&_ul]:list-none [&&.about]:[&_code]:[font:12.5px/18px_var(--font-mono)]";

/** The parts are in a panel beside the app's start page, a tab each: what is known is the kit's rows there, and a part doesn't say the name its tab has. */
export const InPanel = createContext(false);

/** A panel's page, in the panel's own colors: a row's value is quiet. */
const panelPage = `${appInfo} ${plainButtons} ${panelRows} @container [&&_h4]:text-[length:14px] [&_.settings-section>h3]:font-medium [&_.settings-row>div:last-child]:text-kit-ink-2 [&_.settings-row>div:last-child:empty]:hidden [&_.settings-row:has(form)]:flex-wrap [&_.settings-row:has(form)>div:last-child]:w-full [&_.settings-row:has(form)>div:last-child]:max-w-none [--start-tile:var(--kit-hover)] [--start-tile-2:var(--kit-press)] [--start-tile-3:var(--kit-press)] [--start-card:var(--kit-hover)] [--start-card-edge:transparent] text-ui leading-ui`;

export const aboutTag = "about-tag py-0 px-1.5 rounded-[999px] bg-(color:--start-tile) text-muted-foreground text-[length:12px] leading-[18px]";

export const aboutLists = "about-lists grid grid-cols-[minmax(0,1fr)] gap-7 [&>section]:grid [&>section]:grid-cols-[minmax(0,1fr)]";

export const aboutList = "about-list [&>li]:grid [&>li]:grid-cols-[minmax(0,1fr)] [&>li]:gap-0.5 [&>li]:py-2.5 [&>li]:px-0 [&>li]:text-[length:inherit] [&>li+li]:m-0 [&>li+li]:[box-shadow:inset_0_1px_var(--start-tile)] [&>li>span:first-child]:flex [&>li>span:first-child]:flex-wrap [&>li>span:first-child]:items-center [&>li>span:first-child]:gap-2";

const aboutFacts = "about-facts grid grid-cols-[148px_minmax(0,1fr)] items-center gap-[4px_16px] m-0 pt-2.5 [&_dt]:text-muted-foreground [&_dd]:flex [&_dd]:items-center [&_dd]:gap-1 [&_dd]:min-w-0 [&_dd]:min-h-7 [&_dd]:m-0 [&_dd]:select-text @max-[560px]:grid-cols-[minmax(0,1fr)] @max-[560px]:gap-0 @max-[560px]:[&_dd]:mb-1.5";

export const aboutSandbox = "about-sandbox h-98 mt-2.5 overflow-hidden rounded-[12px] bg-background [box-shadow:0_0_0_1px_var(--start-tile-2)] [&[hidden]]:hidden [&>.reveal]:h-full [&_.reveal>*]:min-h-0 [&_iframe]:block [&_iframe]:w-full [&_iframe]:h-full [&_iframe]:border-none [&_iframe]:bg-transparent [&_iframe]:[color-scheme:light_dark] [&+small]:mt-2.5";

export const aboutRow = "about-row flex items-center justify-between gap-4 pt-2.5 text-muted-foreground @max-[560px]:flex-wrap @max-[560px]:gap-2";

export const aboutProblem = "about-problem mt-0 mx-1 mb-4 py-2.5 px-3 rounded-[12px] bg-danger-soft text-danger text-[length:13px] leading-[18px] [.about_&]:mt-2.5 [.about_&]:mx-0 [.about_&]:mb-0";

export const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

export function PanelPage({ children }: { children: ReactNode }) {
  return (
    <InPanel value={true}>
      <div className={panelPage}>
        <div className={`${aboutPage} [&&.about]:px-0 [&&.about]:gap-4`}>{children}</div>
      </div>
    </InPanel>
  );
}

/** A choice of a few, in a row: what is chosen, and a menu of the others under it. */
export function Pick<T extends string>({ label, value, choices, disabled, onPick }: { label: string; value: T; choices: { value: T; label: string }[]; disabled?: boolean; onPick: (value: T) => void }) {
  const trigger = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const now = choices.find((c) => c.value === value)?.label ?? value;
  const rows = choices.map((c) => (
    <MenuItem key={c.value} checked={c.value === value} onClick={() => c.value !== value && onPick(c.value)}>
      {c.label}
    </MenuItem>
  ));
  if (useContext(InPanel)) return <RowChoice label={label} text={now} disabled={disabled}>{rows}</RowChoice>;
  return (
    <>
      <button ref={trigger} type="button" className="about-pick [.about_&]:inline-flex [.about_&]:items-center [.about_&]:gap-1.5 [.about_&]:max-w-full [.about_&]:h-7 [.about_&]:py-0 [.about_&]:pr-2 [.about_&]:pl-3 [.about_&]:rounded-[999px] [.about_&]:bg-(color:--start-tile) [.about_&]:[transition:background-color_80ms_ease-out] [.about_&>span]:overflow-hidden [.about_&>span]:text-ellipsis [.about_&>span]:whitespace-nowrap [.about_&>svg]:flex-none [.about_&>svg]:text-muted-foreground [.about_&:is(:hover,_:focus-visible,_[aria-expanded='true']):not(:disabled)]:bg-(color:--start-tile-2)" aria-haspopup="menu" aria-expanded={open} aria-label={`${label}: ${now}`} disabled={disabled} onClick={() => setOpen(!open)}>
        <span>{now}</span>
        <Icon name="arrow-down-01" size={14} />
      </button>
      {open && (
        <Menu label={label} anchor={trigger.current} align="end" onClose={() => setOpen(false)}>
          {rows}
        </Menu>
      )}
    </>
  );
}

/** One thing known of the app: its name at the left, what it is beside it. In a panel, `long` words are under the name, as `about` is, which is only there. */
export function Fact({ label, long, about, children }: { label: string; long?: boolean; about?: ReactNode; children: ReactNode }) {
  if (useContext(InPanel)) return <SettingsRow label={label} about={long ? children : about}>{!long && children}</SettingsRow>;
  return (
    <>
      <dt>{label}</dt>
      <dd>{children}</dd>
    </>
  );
}

/** `name`: over them in a panel; the dialog has its own heading. */
export const Facts = ({ name, children }: { name?: string; children: ReactNode }) => (useContext(InPanel) ? <SettingsSection name={name}>{children}</SettingsSection> : <dl className={aboutFacts}>{children}</dl>);

/** An address too long for a row: in a panel, as much of it as fits, and a button that copies it. */
export function Address({ children: text, origin }: { children: string; origin?: string }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 1500);
    return () => clearTimeout(timer);
  }, [copied]);
  const code = <code title={text} data-origin={origin}>{text}</code>;
  if (!useContext(InPanel)) return code;
  return (
    <>
      {code}
      <IconButton size="md" icon={copied ? "tick-02" : "copy-01"} label={copied ? "Copied" : "Copy"} tip={copied ? "Copied" : "Copy"} className="flex-none -mr-1.5 [&&]:h-7 [&&]:rounded-full" onClick={() => void copyText(text).then(() => setCopied(true), () => {})} />
    </>
  );
}

export const when = (at: number) => new Date(at).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });

/** Whether what `ref` holds has come into sight yet: once it has, it stays so. */
export function useSeen(ref: React.RefObject<Element | null>): boolean {
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el || seen) return;
    const io = new IntersectionObserver((entries) => entries.some((e) => e.isIntersecting) && setSeen(true));
    io.observe(el);
    return () => io.disconnect();
  }, [ref, seen]);
  return seen;
}
