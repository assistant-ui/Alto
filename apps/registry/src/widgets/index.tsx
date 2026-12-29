// The widgets as the page shows them, each with its code.
import { useEffect, useRef, useState, type ComponentType } from "react";
import type { Drawn } from "../../../kit/src/components";
import { WIDGETS } from "./list";

export { WIDGETS };

const RUN = import.meta.glob<{ default: ComponentType }>(["./*.tsx", "!./index.tsx"], { eager: true });
const CODE = import.meta.glob<string>(["./*.tsx", "!./index.tsx"], { eager: true, import: "default", query: "?raw" });

/** A widget starts once it comes near the screen: some read the news or GitHub, play, or draw with the graphics card. */
function near(Widget: ComponentType): ComponentType {
  return function Near() {
    const node = useRef<HTMLSpanElement>(null);
    const [there, setThere] = useState(false);
    useEffect(() => {
      if (there) return;
      const observer = new IntersectionObserver(([entry]) => entry!.isIntersecting && setThere(true), { rootMargin: "400px" });
      observer.observe(node.current!);
      return () => observer.disconnect();
    }, [there]);
    return there ? <Widget /> : <span ref={node} style={{ height: 200 }} />;
  };
}

export const DRAWN: Drawn = Object.fromEntries(WIDGETS.map(([file]) => [file, { Example: near(RUN[`./${file}.tsx`]!.default), code: CODE[`./${file}.tsx`]!.trimEnd() }]));
