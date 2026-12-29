import { useEffect, useState } from "react";
import "./widget.css";
import "./ai-news.css";

export type Source = { name: string; feed: string; /** Only its stories about AI, where the feed has others too. */ pick?: boolean };
type Story = { title: string; href: string; from: string; at: number; image?: string };

// Papers that let any page read their feed. Most don't, and need a server between.
const SOURCES: Source[] = [
  { name: "WIRED", feed: "https://www.wired.com/feed/tag/ai/latest/rss" },
  { name: "The New York Times", feed: "https://rss.nytimes.com/services/xml/rss/nyt/Technology.xml", pick: true },
];
const ABOUT_AI = /\bA\.?I\b|artificial intelligence|chatbot|OpenAI|ChatGPT|Anthropic|Claude|Gemini|Nvidia/i;
const EVERY = 10 * 60_000;

async function read({ name, feed, pick }: Source, signal: AbortSignal): Promise<Story[]> {
  const answer = await fetch(feed, { signal });
  if (!answer.ok) throw new Error(`${name}: ${answer.status}`);
  const page = new DOMParser().parseFromString(await answer.text(), "text/xml");
  return [...page.querySelectorAll("item")].flatMap((item) => {
    const text = (tag: string) => item.getElementsByTagName(tag)[0]?.textContent?.trim() ?? "";
    const [title, href, at] = [text("title"), text("link"), Date.parse(text("pubDate"))];
    if (!title || !/^https:/.test(href) || !at || (pick && !ABOUT_AI.test(`${title} ${text("description")}`))) return [];
    const image = [...item.getElementsByTagName("media:thumbnail"), ...item.getElementsByTagName("media:content")].map((m) => m.getAttribute("url")).find((url) => url?.startsWith("https:"));
    // WIRED gives the photo as it was taken, and a smaller one for the asking.
    return [{ title, href, from: name, at, image: image?.replace("/master/pass/", "/master/w_720,c_limit/") }];
  });
}

function ago(at: number): string {
  const minutes = Math.max(1, Math.round((Date.now() - at) / 60_000));
  return minutes < 60 ? `${minutes}m ago` : minutes < 1440 ? `${Math.round(minutes / 60)}h ago` : `${Math.round(minutes / 1440)}d ago`;
}

export default function AiNews({ sources = SOURCES, count = 3 }: { sources?: Source[]; count?: number }) {
  const [stories, setStories] = useState<Story[]>();
  const [failed, setFailed] = useState(false);
  const [tries, setTries] = useState(0);
  const feeds = JSON.stringify(sources);
  useEffect(() => {
    const stop = new AbortController();
    const load = async () => {
      const all = await Promise.allSettled((JSON.parse(feeds) as Source[]).map((source) => read(source, stop.signal)));
      if (stop.signal.aborted) return;
      const found = all.flatMap((one) => (one.status === "fulfilled" ? one.value : [])).sort((a, b) => b.at - a.at);
      if (found.length) setStories(found);
      setFailed(!found.length);
    };
    void load();
    const timer = setInterval(load, EVERY);
    return () => (stop.abort(), clearInterval(timer));
  }, [feeds, tries]);

  if (!stories && failed)
    return (
      <div className="widget is-card news news-none">
        <strong>No news came through</strong>
        <button type="button" onClick={() => (setFailed(false), setTries(tries + 1))}>
          Try again
        </button>
      </div>
    );
  // The big one is the newest with a photo.
  const lead = stories?.find((story) => story.image) ?? stories?.[0];
  const rest = stories?.filter((story) => story !== lead).slice(0, count - 1);
  return (
    <div className="widget is-card news" aria-busy={!stories}>
      <header>
        <strong>AI news</strong>
        <time>{new Date().toLocaleDateString("en", { weekday: "long", month: "short", day: "numeric" })}</time>
      </header>
      {lead ? (
        <a className="news-lead" href={lead.href} target="_blank" rel="noreferrer">
          {lead.image && <img src={lead.image} alt="" />}
          <small>
            <b>{lead.from}</b> {ago(lead.at)}
          </small>
          <strong>{lead.title}</strong>
        </a>
      ) : (
        <span className="news-lead news-wait">
          <i />
          <i />
          <i />
        </span>
      )}
      {(rest ?? Array.from({ length: count - 1 }, () => undefined)).map((story, i) =>
        story ? (
          <a key={story.href} className="news-row" href={story.href} target="_blank" rel="noreferrer">
            <span>
              <small>
                <b>{story.from}</b> {ago(story.at)}
              </small>
              <span>{story.title}</span>
            </span>
            {story.image && <img src={story.image.replace("w_720", "w_160")} alt="" />}
          </a>
        ) : (
          <span key={i} className="news-row news-wait">
            <i />
            <i />
          </span>
        ),
      )}
    </div>
  );
}
