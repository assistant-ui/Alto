// @vitest-environment happy-dom
// appos-ui's hover preview on a touch screen, where a tap is both "preview" and "follow": a chip's first tap previews
// and its second follows it; a task's pill (`tapOpens`; Simon, Nov 25: a tap opens its thread at once) follows on one
// tap and previews on a long press, and the tap that ends the press follows nothing. A tap that previews never reaches
// the chip's own onClick.
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, test, vi } from "vitest";
import { HoverPreview } from "appos-ui";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function chip(tapOpens: boolean) {
  const followed: string[] = [];
  const el = document.createElement("div");
  document.body.append(el);
  const root = createRoot(el);
  act(() =>
    root.render(
      <HoverPreview label="Board item" tapOpens={tapOpens} content={<p>Preview</p>}>
        <a href="/board?item=LIFE-1" data-chip onClick={(e) => (e.preventDefault(), followed.push("LIFE-1"))}>
          Pill
        </a>
      </HoverPreview>,
    ),
  );
  const a = el.querySelector<HTMLAnchorElement>("[data-chip]")!;
  const down = () => act(() => void a.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerType: "touch" })));
  const up = () => act(() => void a.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, pointerType: "touch" })));
  const click = () => act(() => void a.click());
  const open = () => a.hasAttribute("aria-describedby");
  return { followed, down, up, click, open, unmount: () => act(() => root.unmount()) };
}

afterEach(() => vi.useRealTimers());

describe("a task pill on a touch screen", () => {
  test("one tap follows it", () => {
    const c = chip(true);
    c.down();
    c.up();
    c.click();
    expect(c.followed).toEqual(["LIFE-1"]);
    expect(c.open()).toBe(false);
    c.unmount();
  });

  test("a long press previews it, and its tap follows nothing", () => {
    vi.useFakeTimers();
    const c = chip(true);
    c.down();
    act(() => void vi.advanceTimersByTime(500));
    expect(c.open()).toBe(true);
    c.up();
    c.click();
    expect(c.followed).toEqual([]);
    // The next tap follows it.
    c.down();
    c.up();
    c.click();
    expect(c.followed).toEqual(["LIFE-1"]);
    c.unmount();
  });
});

test("other chips on a touch screen: the first tap previews, the second follows", () => {
  const c = chip(false);
  c.down();
  c.click();
  expect(c.followed).toEqual([]);
  expect(c.open()).toBe(true);
  c.down();
  c.click();
  expect(c.followed).toEqual(["LIFE-1"]);
  c.unmount();
});
