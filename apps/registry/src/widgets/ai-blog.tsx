import { ArrowUpRight01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useState } from "react";
import { Orb } from "alto-ui/kit/orb";
import "./widget.css";
import "./ai-blog.css";

/** `image`: its picture. Without one it gets a moving one, its own for every `art`, or else its title. */
export type Post = { title: string; from: string; ago: string; href?: string; image?: string; art?: string };
const SAMPLE: Post[] = [
  { title: "A small model learns to say “I don't know”", from: "Research", ago: "2h", art: "first light" },
  { title: "Robots learn by watching home videos", from: "Robotics", ago: "4h", art: "aurora" },
  { title: "A museum guide in 60 languages", from: "Culture", ago: "7h", art: "tide" },
];

export default function AiBlog({ posts = SAMPLE }: { posts?: Post[] }) {
  const [on, setOn] = useState(0);
  const lead = posts[on] ?? posts[0];
  if (!lead) return null;
  return (
    <div className="widget is-card blog">
      <div className="blog-lead">
        <div className="blog-cover">{lead.image ? <img src={lead.image} alt="" /> : <Orb seed={lead.art ?? lead.title} width={336} height={148} radius={0} speed={0.5} />}</div>
        <div key={lead.title} className="blog-words">
          <strong>{lead.title}</strong>
          <small>
            {lead.from} · {lead.ago}
          </small>
        </div>
        {lead.href && (
          <a href={lead.href} target="_blank" rel="noreferrer" aria-label={`Read “${lead.title}”`}>
            <HugeiconsIcon icon={ArrowUpRight01Icon} size={18} />
          </a>
        )}
      </div>
      {posts.slice(0, 3).map((story, i) => (
        <button key={story.title} type="button" aria-pressed={i === on} onClick={() => setOn(i)}>
          <span className="blog-art">{story.image ? <img src={story.image} alt="" /> : <Orb seed={story.art ?? story.title} size={40} radius={12} still />}</span>
          <span>
            <span>{story.title}</span>
            <small>
              {story.from} · {story.ago}
            </small>
          </span>
        </button>
      ))}
    </div>
  );
}
