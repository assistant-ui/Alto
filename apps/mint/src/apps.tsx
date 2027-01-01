// Your apps, one row each. A press on one opens its builds under it: put one live, go back to one that was, open it or
// copy its link. What reaches other people asks first.
import { Copy01Icon, LinkSquare02Icon, MoreHorizontalIcon, ViewOffSlashIcon } from "@hugeicons/core-free-icons";
import { alto, CloudError } from "@alto-os/sdk";
import { agoShort } from "alto-ui/ago";
import { copyText } from "alto-ui/clipboard";
import { errorText } from "alto-ui/error-text";
import { Badge, Confirm, Fold, Icon, IconButton, Item, Menu, Notice, Skeleton, SkeletonReveal } from "alto-ui/kit";
import { isRetryable } from "alto-ui/retry";
import { useMinute } from "alto-ui/use-minute";
import { useCallback, useEffect, useRef, useState } from "react";
import { AppTile, huesOf } from "./app-tile";
import { day, type App, type Ask, type Deployment, type Detail } from "./store";

type Question = { title: string; text: string; action: string; danger?: boolean; run: () => Promise<void> };
export type Say = (toast: { text: string; detail?: string; good?: boolean; problem?: boolean }) => void;

/** How many builds show before "Show all". */
const FEW = 5;

/** `down`: Alto took the app down, so its builds don't open. `change`: what its button says; none for the live build and one with the same contents. */
function Build({ d, state, again, down, change, onChange, say }: { d: Deployment; state?: "live" | "last"; again?: boolean; down?: boolean; change?: string; onChange: () => void; say: Say }) {
  useMinute();
  const { open } = d.links;
  return (
    <li className="build" aria-label={`Build ${d.build}`}>
      <div className="build-words">
        <p>
          <strong>{d.version}</strong>
          {state && <Badge tone={state === "live" ? "good" : "outline"}>{state === "live" ? "Live" : "Last live"}</Badge>}
        </p>
        <p>{[agoShort(d.created), again && "Went back to this", d.note].filter(Boolean).join(" · ")}</p>
      </div>
      {change && (
        <button type="button" className="outline-btn" onClick={onChange}>
          {change}
        </button>
      )}
      {!down && (
        <Menu label={`More for ${d.version}`} align="end" trigger={<IconButton icon={MoreHorizontalIcon} label="More" />}>
          <Item icon={LinkSquare02Icon} onSelect={() => void alto.openExternal(open).catch((e: unknown) => say({ problem: true, text: "Couldn't open this build", detail: errorText(e) }))}>
            Open this build
          </Item>
          <Item icon={Copy01Icon} onSelect={() => void copyText(open).then(() => say({ good: true, text: "Link copied" }), () => say({ problem: true, text: "Couldn't copy the link" }))}>
            Copy link
          </Item>
        </Menu>
      )}
    </li>
  );
}

const BuildsWaiting = ({ count }: { count: number }) => (
  <ul className="builds">
    {Array.from({ length: Math.min(count, FEW) }, (_, i) => (
      <li key={i} className="build">
        <span className="words-waiting">
          <Skeleton width={48} height={14} />
          <Skeleton width={136} height={12} />
        </span>
      </li>
    ))}
  </ul>
);

/** `onChanged`: the store has changed, so its apps are read again. */
function AppRow({ ask, app, hue, open, onOpen, onChanged, say }: { ask: Ask; app: App; hue?: number; open: boolean; onOpen: () => void; onChanged: () => Promise<void>; say: Say }) {
  const { slug, name } = app;
  const [detail, setDetail] = useState<Detail>();
  const [problem, setProblem] = useState<string>();
  const [all, setAll] = useState(false);
  // The question stays while its dialog goes.
  const [question, setQuestion] = useState<Question>();
  const [asking, setAsking] = useState(false);
  // A read started before an action's own can answer after it: only the newest read is shown.
  const reads = useRef(0);
  const load = useCallback(async () => {
    const n = ++reads.current;
    try {
      const read = await ask<Detail>("app", { app: slug });
      if (n !== reads.current) return;
      setDetail(read);
      setProblem(undefined);
    } catch (e) {
      if (n === reads.current) setProblem(errorText(e));
    }
  }, [ask, slug]);
  // Read again when the person comes back: their terminal may have deployed meanwhile.
  useEffect(() => {
    if (!open) return;
    void load();
    window.addEventListener("focus", load);
    return () => {
      reads.current++;
      window.removeEventListener("focus", load);
    };
  }, [open, load]);

  const list = detail?.deployments ?? [];
  const history = detail?.promotions ?? [];
  const live = list.find((d) => d.id === detail?.app.production?.id);
  /** Nobody gets it now: Alto took it down, or it is unlisted. */
  const off = app.down || !!app.unlisted;
  /** A build that went out again has the contents of the one it came from. */
  const same = (d: Deployment) => !!live && (d.rollbackOf ?? d.id) === (live.rollbackOf ?? live.id);
  const few = all ? list : list.filter((d, i) => i < FEW || d === live);

  async function run(op: string, input: Record<string, unknown>, done: string, failed: string) {
    try {
      await ask(op, { app: slug, ...input });
      say({ good: true, text: done });
    } catch (e) {
      // Without an answer it may be done all the same: said, never sent again. The builds are read again below.
      // A `temporary` one got no token, so nothing was sent; but a timeout may be the call's own.
      say(isRetryable(e) && !(e instanceof CloudError && e.temporary && e.code !== "timeout") ? { problem: true, text: "It isn't clear whether this went through", detail: "Look before you try again." } : { problem: true, text: failed, detail: errorText(e) });
    }
    await Promise.all([open && load(), onChanged()]);
  }
  const put = (q: Question) => (setQuestion(q), setAsking(true));

  /** Who gets it. A build below one that was live goes out as a new one, as an installed app never goes down a build. */
  const reach = (build: number) =>
    [
      app.unlisted ? "It's unlisted, so nobody gets it until you list it again." : history.length ? `Everyone who has ${name} gets it on their next update check.` : "It becomes public in your store, for anyone to add.",
      history.some((p) => p.build >= build) && "It goes out as a new build with the same contents.",
    ]
      .filter(Boolean)
      .join(" ");
  const wasLive = (d: Deployment) => history.some((p) => p.deployment === d.id);
  const change = (d: Deployment) =>
    put({
      title: wasLive(d) ? `Go back to ${name} ${d.version}?` : `Put ${name} ${d.version} live?`,
      text: reach(d.build),
      action: wasLive(d) ? "Go back" : "Put live",
      run: () => run("promote", { deployment: d.id }, app.unlisted ? `${name} ${d.version} goes out once you list it again` : `${name} ${d.version} is live`, `${name} ${d.version} didn't go live`),
    });
  const unlist = () =>
    put({
      title: `Unlist ${name}?`,
      text: "Your store stops offering it, so nobody new gets it. People who have it keep the build they run, and you can list it again.",
      action: "Unlist",
      danger: true,
      run: () => run("unlist", {}, `${name} is unlisted`, `${name} wasn't unlisted`),
    });

  return (
    <li className="app" data-open={open || undefined}>
      <div className="list-row">
        <AppTile name={name} hue={hue} />
        <span className="list-words">
          <strong>
            <button type="button" className="list-open" aria-expanded={open} aria-controls={`builds-${slug}`} onClick={onOpen}>
              {name}
            </button>
          </strong>
          <span>{app.down ? "Taken down by Alto" : app.unlisted ? "Unlisted" : app.production ? `${app.production.version} is live` : "Not live yet"}</span>
        </span>
        {app.production && !off && (
          <Menu label={`More for ${name}`} align="end" trigger={<IconButton icon={MoreHorizontalIcon} label="More" />}>
            <Item icon={ViewOffSlashIcon} danger onSelect={unlist}>
              Unlist
            </Item>
          </Menu>
        )}
        <Icon name="chevron-down" size={16} />
      </div>
      <Fold id={`builds-${slug}`} open={open}>
        <div className="app-in">
          {app.down && (
            <Notice tone="warning" title={`Alto took down ${name}`}>
              Nobody can get it, and its builds can't be opened or put live. Write to contact@assistant-ui.com if you think that is a mistake.
            </Notice>
          )}
          {!app.down && app.unlisted && (
            <Notice title={`Unlisted since ${day(app.unlisted)}`} action={{ label: "List again", run: () => void run("relist", {}, app.production ? `${name} is in your store again` : `${name} is listed again`, `${name} wasn't listed again`) }}>
              Visitors don't see it. People who have it keep the build they run.
            </Notice>
          )}
          {problem && (
            <Notice tone="problem" title={`Couldn't read ${name}'s builds`} action={{ label: "Try again", run: () => void load() }}>
              {problem}
            </Notice>
          )}
          {(detail || (open && !problem)) && (
            <SkeletonReveal loading={!detail} skeleton={<BuildsWaiting count={app.deployments} />}>
              {detail && (
                <ul className="builds" aria-label={`Builds of ${name}`}>
                  {few.map((d) => (
                    <Build
                      key={d.id}
                      d={d}
                      state={d !== live ? undefined : off ? "last" : "live"}
                      again={!!d.rollbackOf}
                      down={app.down}
                      change={app.down || same(d) ? undefined : wasLive(d) ? "Go back" : "Put live"}
                      onChange={() => change(d)}
                      say={say}
                    />
                  ))}
                </ul>
              )}
            </SkeletonReveal>
          )}
          {few.length < list.length && (
            <button type="button" className="tb show-all" onClick={() => setAll(true)}>
              Show all {list.length} builds
            </button>
          )}
          {all && app.deployments > list.length && <p className="small">Only the newest 100 of {app.deployments} builds show here.</p>}
        </div>
      </Fold>
      {question && (
        <Confirm open={asking} onOpenChange={setAsking} title={question.title} action={question.action} harmless={!question.danger} onAction={question.run}>
          {question.text}
        </Confirm>
      )}
    </li>
  );
}

/** `opened`: the slug of the one whose builds show. */
export const Apps = ({ apps, opened, onOpen, ...rest }: { ask: Ask; apps: App[]; opened?: string; onOpen: (slug: string) => void; onChanged: () => Promise<void>; say: Say }) => {
  const hues = huesOf(apps);
  return (
    <ul className="apps">
      {apps.map((app) => (
        <AppRow key={app.slug} app={app} hue={hues.get(app.slug)} open={app.slug === opened} onOpen={() => onOpen(app.slug === opened ? "" : app.slug)} {...rest} />
      ))}
    </ul>
  );
};

/** Their shape while they are read: as many as there were last time. */
export const AppsWaiting = ({ count }: { count: number }) => (
  <div className="apps">
    {Array.from({ length: count }, (_, i) => (
      <div key={i} className="app">
        <div className="list-row">
          <Skeleton width={36} height={36} radius={10} />
          <span className="words-waiting">
            <Skeleton width={96 + ((i * 37) % 48)} height={14} />
            <Skeleton width={72} height={12} />
          </span>
        </div>
      </div>
    ))}
  </div>
);
