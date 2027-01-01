// What a person can start a picture from: each is a prompt, which goes in the box that asks for one, to send as it is or with
// details of their own. Alto shows them on the app's start page, by their names in the manifest's alto.templates, and an
// empty file has them too. The prompts and the pictures (public/templates/<id>.webp) are the Images block's of assistant-ui
// (assistant-ui.com/blocks/images, MIT), made smaller.
import { ArrowTurnBackwardIcon } from "@hugeicons/core-free-icons";
import { Carousel, IconButton, useNarrow } from "alto-ui/kit";
import { useRef, useState, useSyncExternalStore, type CSSProperties } from "react";
import type { Shape } from "./make";

/** `shape`: the one it is best in, by its name. `tint`: about the picture's own ground. */
export type Template = { id: string; name: string; shape: Shape["name"]; tint: string; prompt: string };
const TEMPLATES: Template[] = [
  { id: "poster", name: "Poster", shape: "Portrait", tint: "#d98a5b", prompt: "A poster with one strong picture and large, clear type. Keep the layout simple enough to read from across a room, and use only the wording given." },
  { id: "interior", name: "Interior design", shape: "Landscape", tint: "#cfa9d6", prompt: "A room, shown as a finished interior. Keep the furniture in proportion and the light believable, and follow the style, size and budget described." },
  { id: "logo", name: "Logo", shape: "Square", tint: "#c9d6df", prompt: "A logo mark that stays recognizable small and large. Use flat shapes and at most two colors, and spell any name exactly as given." },
  { id: "illustration", name: "Illustration", shape: "Square", tint: "#c3bfe6", prompt: "An illustration in one consistent style. Tell the scene clearly, keep the colors to a small palette, and leave lettering out unless asked." },
  { id: "portrait", name: "Portrait", shape: "Portrait", tint: "#b7b0a8", prompt: "A portrait with soft, even light and a plain backdrop. Keep the face natural and unretouched, framed from the shoulders up." },
  { id: "icon", name: "Icon set", shape: "Square", tint: "#17524f", prompt: "A small set of icons drawn to one grid, with one line weight and one color, so they read as a family." },
  { id: "product", name: "Product photo", shape: "Square", tint: "#f0c9d6", prompt: "A product on a clean set, lit like a studio photo. Keep the product true to its description and the background quiet." },
  { id: "merch", name: "Merch", shape: "Square", tint: "#3d74c7", prompt: "A design shown on merchandise, such as a shirt, tote or mug. Keep the artwork inside the printable area and the item realistic." },
  { id: "infographic", name: "Infographic", shape: "Portrait", tint: "#b9cfe6", prompt: "An infographic that explains one idea in a few labelled steps. Use the facts given and nothing else, with short labels." },
  { id: "flyer", name: "Flyer", shape: "Portrait", tint: "#45464f", prompt: "A flyer for an event or notice. Lead with the headline, then the date and place, using only the details given." },
  { id: "book", name: "Book cover", shape: "Portrait", tint: "#6f8fc9", prompt: "A book cover with the title and author set clearly. Suggest the mood of the story without showing its plot." },
  { id: "album", name: "Album cover", shape: "Square", tint: "#c5b9e0", prompt: "A square album cover. Let one image carry the mood, and keep any title small and exactly as given." },
  { id: "packaging", name: "Packaging", shape: "Square", tint: "#e8b093", prompt: "Packaging for a product, shown as the finished box, bag or bottle. Keep the label wording exactly as given." },
  { id: "ad", name: "Ad", shape: "Square", tint: "#cf8fa8", prompt: "An ad with one message and one clear call to act. Use only the wording given and leave room around it." },
  { id: "social", name: "Social post", shape: "Square", tint: "#b3ccb0", prompt: "A picture sized for a social post, with a short line of text that reads at phone size." },
];
export const templateNamed = (name: string) => TEMPLATES.find((one) => one.name === name);
/** The template's prompt that words begin with. */
export const promptIn = (words: string): string => TEMPLATES.find(({ prompt }) => words.startsWith(prompt))?.prompt ?? "";

export const TemplateArt = ({ template: { id, tint } }: { template: Template }) => <img className="template-art" src={`/templates/${id}.webp`} alt="" draggable={false} style={{ background: tint }} />;

/** Four cards are too thin for their prompts here. */
const MIDDLE = matchMedia("(max-width: 1000px)");
const useMiddle = () => useSyncExternalStore((changed) => (MIDDLE.addEventListener("change", changed), () => MIDDLE.removeEventListener("change", changed)), () => MIDDLE.matches);

/** The templates side by side. A card that is pressed turns over: its prompt is on the back. One is turned at a time. */
export function Templates({ onUse }: { onUse: (template: Template) => void }) {
  const [narrow, middle] = [useNarrow(), useMiddle()];
  const [turned, setTurned] = useState<string>();
  return (
    <div className="templates">
      <Carousel label="Templates" show={narrow ? 1 : middle ? 3 : 4}>
        {TEMPLATES.map((template) => (
          <Card
            key={template.id}
            template={template}
            turned={turned === template.id}
            onTurn={(over) => setTurned(over ? template.id : undefined)}
            onUse={() => {
              setTurned(undefined);
              onUse(template);
            }}
          />
        ))}
      </Carousel>
    </div>
  );
}

function Card({ template, turned, onTurn, onUse }: { template: Template; turned: boolean; onTurn: (over: boolean) => void; onUse: () => void }) {
  const front = useRef<HTMLButtonElement>(null);
  const back = useRef<HTMLButtonElement>(null);
  /** Turns it by hand, and the focus goes to the side that shows. */
  const turn = (over: boolean) => {
    onTurn(over);
    requestAnimationFrame(() => (over ? back : front).current?.focus({ preventScroll: true }));
  };
  return (
    <div className="template">
      <div className="flip" data-turned={turned || undefined} onKeyDown={(e) => turned && e.key === "Escape" && !e.defaultPrevented && turn(false)}>
        <button ref={front} type="button" className="flip-front" inert={turned} onClick={() => turn(true)}>
          <TemplateArt template={template} />
          <span>{template.name}</span>
        </button>
        {/* A press beside its buttons turns it back. */}
        <div className="flip-back" inert={!turned} style={{ "--tint": template.tint } as CSSProperties} onClick={(e) => !(e.target as Element).closest("button") && turn(false)}>
          <div className="flip-head">
            <h3>{template.name}</h3>
            <IconButton icon={ArrowTurnBackwardIcon} label="Turn back" onClick={() => turn(false)} />
          </div>
          <p>{template.prompt}</p>
          <button ref={back} type="button" className="solid-btn" onClick={onUse}>
            Use this prompt
          </button>
        </div>
      </div>
    </div>
  );
}
