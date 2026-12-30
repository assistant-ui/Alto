// Miniatures of the three projects. Each also has a text description in its link.
import { Icon } from "./ds/index.ts";

function Route() {
  return (
    <svg aria-hidden viewBox="0 0 156 76" fill="none">
      <g stroke="var(--ink-secondary)" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
        <path d="M62 31C81 31 72 49 93 49m-5-5 6 5-6 5"/>
      </g>
      <g transform="rotate(-7 33 30)">
        <rect x="9" y="6" width="48" height="48" rx="6" fill="#ffe894"/>
        <path d="M18 18h29m-29 6h19" stroke="#ae771d" strokeWidth="2.6" strokeLinecap="round"/>
      </g>
      <g transform="rotate(6 123 46)">
        <rect x="99" y="21" width="48" height="48" rx="6" fill="#a7dcf9"/>
        <path d="M108 33h21m-21 6h28" stroke="#347797" strokeWidth="2.6" strokeLinecap="round"/>
      </g>
    </svg>
  );
}

function Game() {
  return (
    <svg aria-hidden viewBox="0 0 156 76" fill="none">
      <g transform="rotate(-6 56 27)">
        <path d="M28 7h58a12 12 0 0 1 12 12v10a12 12 0 0 1-12 12H45L29 51V41h-1a12 12 0 0 1-12-12V19A12 12 0 0 1 28 7Z" fill="#dccafa"/>
        <path d="M28 20h49m-49 7h32" stroke="#8358be" strokeWidth="2.8" strokeLinecap="round"/>
      </g>
      <g transform="rotate(5 104 45)">
        <rect x="64" y="22" width="80" height="46" rx="9" fill="var(--surface)" stroke="var(--line-strong)"/>
        <rect x="69" y="27" width="33" height="36" rx="5" fill="#c8ecd3"/>
        <rect x="106" y="27" width="33" height="36" rx="5" fill="#ffddd0"/>
        <g fontFamily="var(--font-sans)" fontSize="20" fontWeight="600" textAnchor="middle">
          <text x="85.5" y="52" fill="#256544">2</text>
          <text x="122.5" y="52" fill="#934525">1</text>
        </g>
      </g>
    </svg>
  );
}

function Tally() {
  return (
    <svg aria-hidden viewBox="0 0 156 76" fill="none">
      <g transform="rotate(-4 66 38)">
        <rect x="15" y="7" width="106" height="62" rx="9" fill="#283344"/>
        {[26, 33, 40].map((x) => <circle key={x} cx={x} cy="17" r="2" fill="#b8c5d6"/>)}
        <g strokeWidth="3" strokeLinecap="round">
          <path stroke="#b0d6ff" d="M28 30h15m-8 16h12m-19 8h15"/>
          <path stroke="#c4a1ff" d="M50 30h37m-35 16h22"/>
          <path stroke="#85e4be" d="M35 38h34"/>
        </g>
      </g>
      <g transform="rotate(7 118 46)">
        <rect x="94" y="21" width="50" height="50" rx="13" fill="#5688eb"/>
        <path d="M108 36v20m7-20v20m7-20v20m7-20v20m-25-4 29-12" stroke="white" strokeWidth="2.7" strokeLinecap="round"/>
      </g>
    </svg>
  );
}

const starts = [
  { slug: "first-board", title: "Make your first board", text: "Sketch a route and find it again. No account needed.", Picture: Route },
  { slug: "make-an-app", title: "Make an app with Chat", text: "Describe a scorekeeper and try it out. You’ll need an AI key.", Picture: Game },
  { slug: "build-an-app", title: "Build an app with code", text: "Write a tally app in Alto or use your own editor.", Picture: Tally },
];

export function DocStarts() {
  return (
    <div className="ex-starts">
      {starts.map(({ slug, title, text, Picture }) => (
        <a key={slug} href={`/docs/${slug}`} data-doc>
          <span className="ex-project-art"><Picture /></span>
          <span>{title}<small>{text}</small></span>
          <Icon name="arrow-right-02" size={17} />
        </a>
      ))}
    </div>
  );
}
