// What every screen of Blueprints' page draws with (main.tsx, reviews.tsx): the file's LiveWorker, links that route
// inside the page, times, the header, lists of rows. The look is appos-ui's, as nomOS's and the Board's.
import { CloudError, type LiveWorker } from "appos-client";
import { Button, cn } from "appos-ui";
import { ChevronLeft } from "lucide-react";
import type { ComponentProps, ReactNode } from "react";

let worker: LiveWorker | undefined;
export const setWorker = (w: LiveWorker) => void (worker = w);

export const errorText = (e: unknown) => (e instanceof CloudError || e instanceof Error ? e.message : String(e));

export async function call<T>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await worker!.fetch(path, init);
  const body = (await res.json().catch(() => null)) as (T & { error?: string; message?: string }) | null;
  if (!res.ok) throw new Error(body?.message ?? `Blueprints answered ${res.status}.`);
  return body as T;
}
export const post = <T,>(path: string, body: unknown) => call<T>(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

let navigate = () => {};
/** What go() runs once the address changed: the page reads its route again (main.tsx). */
export const onNavigate = (fn: () => void) => void (navigate = fn);
export function go(path: string) {
  if (location.pathname + location.search !== path) history.pushState(null, "", path);
  window.scrollTo(0, 0);
  navigate();
}

/** A link to one of the page's routes: a plain click stays in the page; ⌘-click and the like are the browser's. */
export function Link({ to, ...props }: ComponentProps<"a"> & { to: string }) {
  return (
    <a
      href={to}
      {...props}
      onClick={(e) => {
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
        e.preventDefault();
        go(to);
      }}
    />
  );
}

function when(at: number): string {
  const s = (Date.now() - at) / 1000;
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  const d = new Date(at);
  return d.toLocaleDateString(undefined, { month: "short", day: "numeric", ...(d.getFullYear() !== new Date().getFullYear() && { year: "numeric" }) });
}
export const Time = ({ at }: { at: number }) => (
  <time dateTime={new Date(at).toISOString()} title={new Date(at).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}>
    {when(at)}
  </time>
);

let markSpace = 0;
/** The shell's chrome over the header's start (appos.markSpace()), which the header keeps clear of. */
export const setMarkSpace = (px: number) => void (markSpace = px);

/** The header: a way back, the title, and a tool (history) at the end. */
export function Header({ title, back, extra }: { title: string; back?: string; extra?: ReactNode }) {
  return (
    <header className="sticky top-0 z-10 grid min-h-bar shrink-0 grid-cols-[2.5rem_1fr_2.5rem] items-center border-b bg-background px-2 pt-[env(safe-area-inset-top)]" style={markSpace ? { paddingInlineStart: markSpace + 8 } : undefined}>
      {back ? (
        <Button asChild variant="ghost" size="icon" className="text-muted-foreground">
          <Link to={back} aria-label="Back">
            <ChevronLeft />
          </Link>
        </Button>
      ) : (
        <span />
      )}
      <h1 className="truncate text-center text-title">{title}</h1>
      {extra ?? <span />}
    </header>
  );
}

/** A screen: its header, its content, and what sits at the bottom in thumb's reach (the review bar). */
export function Screen({ header, foot, children }: { header: ReactNode; foot?: ReactNode; children: ReactNode }) {
  return (
    <div className="flex min-h-dvh flex-col text-body">
      {header}
      <main className="mx-auto w-full max-w-2xl flex-1 px-gutter pt-5 pb-12">{children}</main>
      {foot && <footer className="sticky bottom-0 z-10 border-t bg-background pb-[env(safe-area-inset-bottom)] empty:hidden">{foot}</footer>}
    </div>
  );
}

/** A list's section; a quiet one (what went back, what wasn't taken) is muted. */
export const Section = ({ title, quiet, children }: { title: string; quiet?: boolean; children: ReactNode }) => (
  <section className={cn("mb-8", quiet && "text-muted-foreground")}>
    <h2 className="mb-1 text-meta font-medium text-muted-foreground">{title}</h2>
    {children}
  </section>
);

/** A row in a list: its title, a line, small facts under them; a link when it has somewhere to go. */
export function Row({ to, title, line, meta, aside }: { to?: string; title?: ReactNode; line?: ReactNode; meta?: ReactNode; aside?: ReactNode }) {
  const inner = (
    <>
      <span className="flex min-w-0 flex-col gap-0.5">
        {title && <span className="font-medium">{title}</span>}
        {line && <span>{line}</span>}
        {meta && <span className="text-meta text-muted-foreground">{meta}</span>}
      </span>
      {aside}
    </>
  );
  const row = "flex items-start justify-between gap-3 border-b py-3";
  return to ? (
    <Link to={to} className={cn(row, "outline-none focus-visible:ring-2 focus-visible:ring-ring/50")}>
      {inner}
    </Link>
  ) : (
    <div className={row}>{inner}</div>
  );
}

/** A small count or tag beside a row's title. */
export const Tag = ({ children }: { children: ReactNode }) => <span className="ml-2 rounded-full bg-muted px-2 py-px align-[1px] text-caption font-medium text-muted-foreground">{children}</span>;

export const Quiet = ({ children, className }: { children: ReactNode; className?: string }) => <p className={cn("text-muted-foreground", className)}>{children}</p>;
export const Lede = ({ children }: { children: ReactNode }) => <p className="mb-2 text-meta text-muted-foreground">{children}</p>;
export const Colophon = ({ children, top }: { children: ReactNode; top?: boolean }) => <p className={cn("text-meta text-muted-foreground", top ? "mb-5" : "mt-8")}>{children}</p>;
