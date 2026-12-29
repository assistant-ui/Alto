import { Globe02Icon, MoreHorizontalIcon } from "@hugeicons/core-free-icons";
import { Icon, IconButton, Item, Menu, WebPreview, type AnyIcon } from "alto-ui/kit";
import { FigmaLogo, GithubLogo, NotionLogo } from "alto-ui/kit/logos";
import { useCopy } from "alto-ui/use-copy";
import { useState } from "react";

const PAGES: Record<string, string> = {
  "": "A small site on this computer. Follow a link, then go back.",
  docs: "How Harbor works, a page for each part.",
  pricing: "Free for one person. A few dollars a month for a team.",
};
/** The sites with a mark of their own. The rest have a globe. */
const MARKS: Record<string, AnyIcon> = { "github.com": GithubLogo, "figma.com": FigmaLogo, "notion.com": NotionLogo };
/** What a new tab offers. */
const PLACES = [
  { name: "Harbor", address: "localhost:5173", icon: Globe02Icon },
  { name: "GitHub", address: "github.com", icon: GithubLogo },
  { name: "Figma", address: "figma.com", icon: FigmaLogo },
  { name: "Notion", address: "notion.com", icon: NotionLogo },
];
/** Where a tab has been, and which of them it is at. */
type Tab = { id: string; been: string[]; at: number };

function Page({ address, onGo, picked }: { address: string; onGo?: (address: string) => void; picked?: string }) {
  const [host = "", path = ""] = address.split("/");
  const away = host !== "localhost:5173";
  if (!address)
    return (
      <div style={{ display: "grid", gap: 12, maxWidth: 400, margin: "0 auto", padding: "48px 20px 24px" }}>
        <h2 style={{ padding: "0 8px", font: "500 14px/20px var(--font)" }}>Favorites</h2>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(4, minmax(0, 1fr))" }}>
          {PLACES.map(({ name, address, icon }) => (
            <button key={name} type="button" className="tb" style={{ flexDirection: "column", gap: 8, height: "auto", padding: "8px 0", borderRadius: 16 }} onClick={() => onGo?.(address)}>
              <span style={{ display: "grid", placeItems: "center", width: 48, height: 48, borderRadius: 12, background: "var(--track)" }}>
                <Icon name={icon} size={24} />
              </span>
              {name}
            </button>
          ))}
        </div>
      </div>
    );
  return (
    <div style={{ display: "grid", gap: 16, maxWidth: 480, margin: "0 auto", padding: "24px 20px" }}>
      {!away && <nav style={{ display: "flex", gap: 4, marginLeft: -10 }}>
        {["Home", "Docs", "Pricing"].map((name) => (
          <button key={name} type="button" className="tb" onClick={() => onGo?.(name === "Home" ? host : `${host}/${name.toLowerCase()}`)}>
            {name}
          </button>
        ))}
      </nav>}
      <h2 style={{ font: "500 24px/30px var(--font)" }}>{away ? address : path ? path[0]!.toUpperCase() + path.slice(1) : "Harbor"}</h2>
      <p style={{ color: "var(--ink-2)" }}>{away ? "Your app puts the site here." : PAGES[path] ?? "There is no page here."}</p>
      {picked && <p role="status">You picked “{picked}”</p>}
    </div>
  );
}

export default function Browser() {
  const [tabs, setTabs] = useState<Tab[]>([{ id: "a", been: ["localhost:5173"], at: 0 }, { id: "b", been: ["github.com"], at: 0 }]);
  const [open, setOpen] = useState("a");
  const [picked, setPicked] = useState<string>();
  const tab = tabs.find((t) => t.id === open)!;
  const address = tab.been[tab.at]!;
  const { said, copy } = useCopy(address);
  const change = (to: Partial<Tab>) => setTabs(tabs.map((t) => (t === tab ? { ...t, ...to } : t)));
  const go = (to: string) => change({ been: [...tab.been.slice(0, tab.at + 1), to], at: tab.at + 1 });
  const add = () => {
    const id = crypto.randomUUID();
    setTabs([...tabs, { id, been: [""], at: 0 }]);
    setOpen(id);
  };
  const close = (id: string) => {
    const left = tabs.filter((t) => t.id !== id);
    setTabs(left);
    if (id === open) setOpen(left[0]!.id);
  };
  return (
    <WebPreview
      tabs={tabs.map((t) => ({ id: t.id, label: t.been[t.at] || "New tab", icon: MARKS[t.been[t.at]!.split("/")[0]!] }))}
      tab={open}
      address={address}
      onTab={setOpen}
      onCloseTab={tabs.length > 1 ? close : undefined}
      onNewTab={add}
      onGo={go}
      onBack={tab.at > 0 ? () => change({ at: tab.at - 1 }) : undefined}
      onForward={tab.at < tab.been.length - 1 ? () => change({ at: tab.at + 1 }) : undefined}
      onReload={() => setPicked(undefined)}
      onPick={(element) => setPicked(element.textContent ?? "")}
      picture={(id) => {
        const { been, at } = tabs.find((t) => t.id === id)!;
        return <Page address={been[at]!} picked={id === open ? picked : undefined} />;
      }}
      actions={
        <div className="pill">
          <Menu label="More" align="end" trigger={<IconButton icon={MoreHorizontalIcon} label="More" />}>
            <Item onSelect={() => window.print()}>Print</Item>
            {address && <Item keepOpen onSelect={copy}>{said ?? "Copy the address"}</Item>}
          </Menu>
        </div>
      }
    >
      <Page address={address} onGo={go} picked={picked} />
    </WebPreview>
  );
}
