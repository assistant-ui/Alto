import { ArrowLeft01Icon, ArrowRight01Icon } from "@hugeicons/core-free-icons";
import { Carousel as Root, CarouselContent, CarouselItem, CarouselNext, CarouselPrevious, CarouselViewport } from "@ui-sdk/react/carousel";
import { Children, type CSSProperties, type ReactNode } from "react";
import { cx } from "./cx";
import { Glass } from "./glass";
import { Icon } from "./icons";
import { Tip } from "./overlays/tip";
import "./glass-bar.css";
import "./carousel.css";

/**
 * Its children side by side, `show` of them at a time, with a button at each side for the rest. A swipe and the arrow keys move it too.
 * `start`: which child it opens at, by its place (0 is the first), such as the one picked. `large`: one big card at a time, as wide as the column, with the buttons on glass over its edges.
 */
export function Carousel({ label, show = 1, start = 0, large, children }: { label: string; show?: number; start?: number; large?: boolean; children: ReactNode }) {
  const step = (name: string, Part: typeof CarouselNext, icon: typeof ArrowLeft01Icon) => {
    const button = (
      <Tip label={name}>
        <Part className={large ? undefined : "ib"} aria-label={name}>
          <Icon name={icon} size={large ? 20 : 16} />
        </Part>
      </Tip>
    );
    return large ? (
      <Glass live className="glass-btn is-round">
        {button}
      </Glass>
    ) : (
      button
    );
  };
  return (
    <Root className={cx("carousel", large && "is-large")} aria-label={label} slidesPerPage={large ? 1 : show} defaultPage={Math.floor(start / (large ? 1 : show)) + 1} style={large ? undefined : ({ "--show": show } as CSSProperties)}>
      {step("Previous", CarouselPrevious, ArrowLeft01Icon)}
      <CarouselViewport className="carousel-view">
        <CarouselContent className="carousel-row">
          {Children.toArray(children).map((child, i) => (
            <CarouselItem key={(child as { key?: string }).key ?? i} className="carousel-item">
              {child}
            </CarouselItem>
          ))}
        </CarouselContent>
      </CarouselViewport>
      {step("Next", CarouselNext, ArrowRight01Icon)}
    </Root>
  );
}
