import { useEffect, useRef, useState } from "react";
import { ago } from "../text/ago";
import { useMinute } from "../text/use-minute";
import { Icon, Item, Menu, SkeletonReveal } from "../kit";
import type { AppInfoProps } from "./index";
import { channelName, CUSTOM, Fact, Facts, FactsSkeleton, Long, Part, When } from "./parts";
import { updatesOf, type AppUpdates, type ListedApp } from "./says";

const MODES = { auto: "Automatic", ask: "Ask first", off: "Off" };
/** How an app gets its updates, and how the last check went. */
export function Updates({ app, askFeed, onInstalled }: { app: ListedApp; askFeed: AppInfoProps["askFeed"]; onInstalled: () => void }) {
  useMinute();
  const [read, setRead] = useState<AppUpdates | "failed">();
  const [doing, setDoing] = useState<"check" | "install">();
  const here = useRef(true);
  const ask = async (op: Parameters<typeof updatesOf>[1]) => {
    if (op === "check" || op === "install") setDoing(op);
    try {
      const now = await updatesOf(app, op);
      if (here.current) setRead(now);
      // Its version is in the listing.
      if (op === "install") onInstalled();
    } catch {
      if (here.current) setRead("failed");
    } finally {
      if (here.current) setDoing(undefined);
    }
  };
  useEffect(() => {
    here.current = true;
    void ask("read");
    return () => void (here.current = false);
  }, [app.key, app.version]);
  if (read === "failed")
    return (
      <Facts label="Updates">
        <Fact name="Couldn't read its updates">
          <button type="button" className="outline-btn" onClick={() => void ask("read")}>
            Try again
          </button>
        </Fact>
      </Facts>
    );
  return (
    <Part label="Updates">
      <SkeletonReveal loading={!read} skeleton={<FactsSkeleton n={3} noted />}>
        {/* One made here follows no feed, and one opened by URL its address. */}
        {read?.address ? (
          <dl>
            <Fact name="Follows its address" note="It is the build served there">
              <Long href={read.address}>{read.address}</Long>
            </Fact>
          </dl>
        ) : !read?.mode ? (
          <p>No updates</p>
        ) : (
          <dl>
            <Fact name={doing === "check" ? "Checking" : read.error ? "Check failed" : read.status ? "Checked" : read.lastCheck ? "Up to date" : "Not checked yet"} note={read.lastCheck && `Last checked ${ago(read.lastCheck)}`}>
              <button type="button" className="outline-btn" aria-busy={doing === "check"} aria-disabled={!!doing} onClick={() => doing || void ask("check")}>
                Check now
              </button>
            </Fact>
            {read.error && <Fact name="What went wrong" note={read.error} />}
            {((read.status && read.status !== read.error) || read.available) && (
              <Fact name="Update" note={read.status}>
                {read.available && (
                  <button type="button" className="outline-btn" aria-busy={doing === "install"} aria-disabled={!!doing} onClick={() => doing || void ask("install")}>
                    {doing === "install" ? "Updating" : "Update"}
                  </button>
                )}
              </Fact>
            )}
            <Fact name="Install updates">
              <Menu
                label="Install updates"
                align="end"
                trigger={
                  <button type="button" className="outline-btn" aria-label={`Install updates: ${MODES[read.mode]}`}>
                    <span>{MODES[read.mode]}</span>
                    <Icon name="chevron-down" size={14} />
                  </button>
                }
              >
                {(Object.keys(MODES) as (keyof typeof MODES)[]).map((mode) => (
                  <Item key={mode} checked={mode === read.mode} onSelect={() => mode !== read.mode && void ask(mode)}>
                    {MODES[mode]}
                  </Item>
                ))}
              </Menu>
            </Fact>
            {read.channel && (
              <Fact name="Channel">
                <Menu
                  label="Channel"
                  align="end"
                  trigger={
                    <button type="button" className="outline-btn" aria-label={`Channel: ${channelName(read.channel)}`}>
                      <span>{channelName(read.channel)}</span>
                      <Icon name="chevron-down" size={14} />
                    </button>
                  }
                >
                  {read.channels?.map((name) => (
                    <Item key={name} checked={name === read.channel} onSelect={() => name !== read.channel && void ask(`channel=${encodeURIComponent(name)}`)}>
                      {channelName(name)}
                    </Item>
                  ))}
                  <Item checked={read.channel === CUSTOM} onSelect={() => askFeed(read.channel === CUSTOM ? (read.feed ?? "") : "", async (url) => setRead(await updatesOf(app, `feed=${encodeURIComponent(url)}`)))}>
                    {channelName(CUSTOM)}
                  </Item>
                </Menu>
              </Fact>
            )}
            {read.feed && (
              <Fact name="Feed">
                <Long href={read.feed}>{read.feed}</Long>
              </Fact>
            )}
            {read.updated && <When name="Last updated" note={read.updated.from ? `${read.updated.from} to ${read.updated.to}` : `To ${read.updated.to}`} at={read.updated.at} />}
          </dl>
        )}
      </SkeletonReveal>
    </Part>
  );
}
