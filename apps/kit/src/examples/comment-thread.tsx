import { CommentThread, type ThreadComment } from "alto-ui/kit";
import { lay } from "alto-ui/lay";
import { useState } from "react";

const HOUR = 3_600_000;
const FIRST: ThreadComment[] = [
  { id: "a", by: { name: "Bo Lind" }, at: Date.now() - 3 * HOUR, text: "Is the tram running on Sunday?", reactions: [{ emoji: "👀", count: 2 }] },
  { id: "b", by: { name: "Ana Reis" }, mine: true, at: Date.now() - HOUR, text: "Yes, every 20 minutes from nine." },
];

export default function Comments() {
  const [comments, setComments] = useState(FIRST);
  const [resolved, setResolved] = useState(false);
  const change = (id: string, to: (c: ThreadComment) => ThreadComment) => setComments(comments.map((c) => (c.id === id ? to(c) : c)));
  const react = (id: string, emoji: string) =>
    change(id, (c) => {
      const had = c.reactions?.find((r) => r.emoji === emoji);
      const rest = (c.reactions ?? []).filter((r) => r !== had);
      const count = (had?.count ?? 0) + (had?.mine ? -1 : 1);
      return { ...c, reactions: count ? [...rest, { emoji, count, mine: !had?.mine }] : rest };
    });
  return (
    <div className="card" style={{ width: "min(340px, 100%)", padding: 0 }}>
      <CommentThread
        comments={comments}
        resolved={resolved}
        me={{ name: "Ana Reis" }}
        onReply={(text) => setComments([...comments, { id: crypto.randomUUID(), by: { name: "Ana Reis" }, mine: true, at: Date.now(), text }])}
        onResolve={setResolved}
        onReact={react}
        onEdit={({ id, text, from }) => change(id, (c) => ({ ...c, text: lay(from, text, c.text).text, edited: true }))}
        onRemove={(id) => setComments(comments.filter((c) => c.id !== id))}
      />
    </div>
  );
}
