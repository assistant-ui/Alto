// From SaaS to SaaF, software as a service to software as a file: an app behind a sign-in, on somebody's server, comes off its cable and is a file of your own.
import { Folder01Icon, PencilEdit02Icon, SentIcon, SquareLock02Icon } from "@hugeicons/core-free-icons";
import { Icon } from "alto-ui/kit/icons";
import { Scrubber } from "alto-ui/kit/scrubber";
import { useEffect, useRef, useState, type CSSProperties } from "react";
import { calm, useInView } from "./parts/playing";
import "./widget.css";
import "./service-to-file.css";

const ROWS = [["Rent", 1240], ["Food", 460], ["Trains", 120], ["Fun", 210]] as const;
const YOURS = [["Keep it", Folder01Icon], ["Send it", SentIcon], ["Change it", PencilEdit02Icon]] as const;
const CABLE = "M112 152C142 152 134 196 158 196S158 152 184 152";
const TAKES = 1300;

export default function ServiceToFile() {
  const root = useRef<HTMLElement>(null);
  const seen = useInView(root);
  // 0: a service. 1: a file.
  const [far, setFar] = useState(0);
  const [theirs, setTheirs] = useState(false);
  const run = useRef(0);
  const dragging = useRef(false);
  const now = useRef(far);
  now.current = far;

  const go = (to: 0 | 1) => {
    cancelAnimationFrame(run.current);
    if (calm()) return setFar(to);
    const from = now.current;
    const start = performance.now();
    const step = (at: number) => {
      const t = Math.min(1, Math.max(0, (at - start) / (TAKES * Math.max(0.35, Math.abs(to - from)))));
      setFar(from + (to - from) * (t < 0.5 ? 4 * t ** 3 : 1 - (2 - 2 * t) ** 3 / 2));
      if (t < 1) run.current = requestAnimationFrame(step);
    };
    run.current = requestAnimationFrame(step);
  };
  useEffect(() => () => cancelAnimationFrame(run.current), []);
  // By itself it goes one way, once each time it comes into view, until somebody takes it.
  useEffect(() => {
    if (theirs) return;
    if (calm()) return setFar(1);
    if (!seen) {
      cancelAnimationFrame(run.current);
      return setFar(0);
    }
    const wait = setTimeout(go, 1400, 1);
    return () => clearTimeout(wait);
  }, [seen, theirs]);

  const value = far * 100;
  const file = far > 0.5;
  const take = (to: 0 | 1) => (setTheirs(true), go(to));
  return (
    <section ref={root} className="widget service-to-file" data-file={file || undefined} style={{ "--p": far } as CSSProperties} aria-label="From software as a service to software as a file">
      <div className="service-to-file-words">
        <small>From SaaS to SaaF</small>
        {/* Both words stay, so what it was can be read beside what it is. */}
        <h2 aria-label={`Software as a ${file ? "file" : "service"}`}>
          Software as a <br />
          <s>service</s> <b>file</b>
        </h2>
        <p>
          <span aria-hidden={file}>The app is on their server, behind their sign-in, for as long as you pay.</span>
          <span aria-hidden={!file}>The app is a file, and it’s yours. Keep it, send it, change it.</span>
        </p>
        <div className="service-to-file-slide" onPointerDownCapture={(e) => {
          if (e.isPrimary && !e.button && (e.target as Element).closest(".scrubber")) dragging.current = true;
        }}>
          <button type="button" aria-pressed={!file} onClick={() => take(0)}>SaaS</button>
          <Scrubber
            bare
            label="From SaaS to SaaF"
            value={value}
            format={(v) => v.toFixed(0)}
            onChange={(to) => {
              cancelAnimationFrame(run.current);
              setTheirs(true);
              // A key or a screen reader steps toward one end, even halfway through a slide.
              setFar(dragging.current ? to / 100 : to > value ? 1 : 0);
            }}
            onEnd={(to) => {
              if (!dragging.current) return;
              dragging.current = false;
              go(to > 50 ? 1 : 0);
            }}
          />
          <button type="button" aria-pressed={file} onClick={() => take(1)}>SaaF</button>
        </div>
      </div>
      <div className="service-to-file-art" aria-hidden>
        <div className="service-to-file-stage" onClick={() => take(file ? 0 : 1)}>
          <svg className="service-to-file-cable" viewBox="0 0 520 300">
            <path d={CABLE} pathLength={1} />
            <path className="service-to-file-bits" d={CABLE} pathLength={1} />
          </svg>
          <div className="service-to-file-server">
            {[0, 1, 2].map((i) => (
              <p key={i}>
                <i style={{ animationDelay: `${i * -0.7}s` }} />
                <span />
              </p>
            ))}
          </div>
          <div className="service-to-file-yours">
            {YOURS.map(([what, icon], i) => (
              <span key={what} style={{ "--i": i } as CSSProperties}>
                <Icon name={icon} size={24} />
                {what}
              </span>
            ))}
          </div>
          <div className="service-to-file-sheet">
            <div>
              <header>
                <i />
                <i />
                <i />
                <span>app.budgetly.example</span>
              </header>
              <small>Budget.wbn</small>
              <div className="service-to-file-text">
                <strong>Our budget</strong>
                {ROWS.map(([name, cost]) => (
                  <p key={name}>
                    <span>{name}</span>
                    <i>
                      <b style={{ width: `${(cost / ROWS[0][1]) * 100}%` }} />
                    </i>
                    <span>${cost.toLocaleString("en-US")}</span>
                  </p>
                ))}
              </div>
            </div>
            <i className="service-to-file-fold" />
          </div>
          <span className="service-to-file-lock">
            <Icon name={SquareLock02Icon} size={16} />
            Sign in to see it
          </span>
          <span className="service-to-file-price">$12 a month</span>
        </div>
      </div>
    </section>
  );
}
