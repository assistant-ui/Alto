// The line that says where a candidate stands (progress.ts), and what a person can press for it.
import { Button, cn } from "alto-ui";
import { ArrowUpRight } from "lucide-react";
import type { ReactNode } from "react";
import { candidateLabel, type HiringSettings, type Listed } from "../shared/hiring";
import { offerWord, placeName, reached, standing, type Standing } from "../shared/progress";
import { day, first, Minute } from "./parts";

export type Pressed = "next" | "offer" | "later" | "missed" | "no" | "stop";
export type Decide = (c: Listed, what: Pressed) => Promise<void>;

/** Drawn again each minute, as its times go on. */
export const Stands = ({ c, settings, children }: { c: Listed; settings: HiringSettings; children: (s: Standing) => ReactNode }) => <Minute>{(now) => children(standing(c, settings, now))}</Minute>;

/** Bold with a dot where it waits for the person. Everything else is quiet. */
export function Line({ s, settings, className }: { s: Standing; settings: HiringSettings; className?: string }) {
  const waits = s.turn === "you" && !s.later;
  return (
    <span className={cn("flex min-w-0 items-baseline gap-1.5", waits ? "font-semibold text-foreground" : "text-muted-foreground", className)} data-hiring-line={s.turn}>
      {waits && <span aria-hidden className="size-1.5 shrink-0 -translate-y-px rounded-full bg-amber-500" />}
      {/* An agent's name stays as it is written. */}
      <span className="min-w-0">{settings.agent && s.line.startsWith(settings.agent) ? s.line : first(s.line, {})}</span>
    </span>
  );
}

/** A yes, no, or later: after screening, or after a call, which may not have taken place (`missed`). `onWords`: a yes with a line of their own. */
export function DecideButtons({ c, s, settings, decide, missed = false, onWords }: { c: Listed; s: Standing; settings: HiringSettings; decide: Decide; missed?: boolean; onWords?: () => void }) {
  const offer = s.place === "second";
  const press = (what: Pressed) => void decide(c, what);
  return (
    <div role="group" aria-label={`Decide about ${candidateLabel(c)}`} className="flex flex-wrap items-center gap-1.5" data-hiring-decide>
      <Button size="sm" onClick={() => press(offer ? "offer" : "next")}>
        {offer ? offerWord(settings) : s.place === "first" ? "Next round" : "Invite"}
      </Button>
      <Button size="sm" variant="secondary" onClick={() => press("no")}>
        No
      </Button>
      <Button size="sm" variant="ghost" onClick={() => press("later")}>
        Later
      </Button>
      {(onWords && !offer) || (missed && s.press === "called") ? (
        <span className="flex flex-wrap sm:ml-auto">
          {onWords && !offer && (
            <Button size="sm" variant="ghost" className="text-muted-foreground" onClick={onWords} data-hiring-interview>
              Invite with a line of yours
            </Button>
          )}
          {missed && s.press === "called" && (
            <Button size="sm" variant="ghost" className="text-muted-foreground" onClick={() => press("missed")}>
              It didn't happen
            </Button>
          )}
        </span>
      ) : null}
    </div>
  );
}

/** The calls they had, with their days. */
export function Calls({ c, settings }: { c: Listed; settings: HiringSettings }) {
  const { calls } = reached(c, Date.now());
  if (!calls.length) return null;
  return (
    <p className="mt-1 text-xs text-muted-foreground" data-hiring-calls>
      {calls.map((x) => `${placeName(x.place, settings)} ${x.unsure ? "maybe " : ""}${day(x.at)}`).join(" · ")}
    </p>
  );
}

/** What makes them strong, and where it can be seen. Before anybody has said it, how their note begins. */
export function Proof({ c }: { c: Listed }) {
  const proof = c.summary?.proof;
  const words = proof?.text ?? c.summary?.text.split("\n").find((l) => l.trim());
  if (!words) return null;
  return (
    <p className="flex min-w-0 flex-wrap items-baseline gap-x-1.5 text-xs leading-relaxed text-foreground/80" data-hiring-proof>
      <span className={proof ? "" : "line-clamp-2"}>{words}</span>
      {proof?.url && (
        <a href={proof.url} target="_blank" rel="noreferrer noopener" className="inline-flex max-w-full min-w-0 items-center gap-0.5 text-foreground underline decoration-foreground/25 underline-offset-2 hover:decoration-foreground">
          <span className="truncate">{proof.url.replace(/^https?:\/\/(www\.)?/, "").replace(/\/$/, "")}</span>
          <ArrowUpRight className="size-3 shrink-0" aria-hidden />
        </a>
      )}
    </p>
  );
}
