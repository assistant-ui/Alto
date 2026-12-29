import type { ReactNode } from "react";
import { cx } from "./cx";
import "./layers.css";

/** What was made, with what was asked for on top of it at its corner. `side`: which one. On a phone the one is under the other. */
export const Layers = ({ side = "right", front, children }: { side?: "left" | "right"; front: ReactNode; children: ReactNode }) => (
  <div className={cx("layers", side === "left" && "is-left")}>
    <div>{children}</div>
    <div>{front}</div>
  </div>
);

/** A site in a window, by its `address`. To browse in, `WebPreview`. */
export const SiteFrame = ({ address, children }: { address: string; children: ReactNode }) => (
  <section className="site-frame" aria-label={address}>
    <header>
      <i />
      <i />
      <i />
      <span>{address}</span>
    </header>
    <div>{children}</div>
  </section>
);

/** An email or a poster of a brand's, by its picture. */
export const Poster = ({ brand, title, image, foot }: { brand: string; title: string; image: string; foot?: string }) => (
  <article className="poster">
    <header>{brand}</header>
    <div>
      <img src={image} alt="" draggable={false} />
      <h3>{title}</h3>
    </div>
    {foot && <footer>{foot}</footer>}
  </article>
);
