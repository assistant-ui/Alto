// node --test apps/lightbox/test/*.test.ts
// A scene's frame opens only a page on its source's origin, over http(s). The URL parser drops spaces, tabs and
// newlines, so a page that looks relative can parse as javascript: or as another host; a javascript: frame runs as
// Lightbox.
import assert from "node:assert/strict";
import { test } from "node:test";
import { frameSrc } from "../src/model.ts";

const source = "https://scenes.example.com/app/";
const scene = (page: string, phoneQuery?: string) => ({ id: "s", surface: "Board", title: "Board", page, ...(phoneQuery && { phoneQuery }) });

for (const [name, page] of [
  ["a leading space before javascript:", " javascript:alert(document.domain)//"],
  ["a tab inside javascript", "java\tscript:alert(document.domain)//"],
  ["a newline inside javascript", "java\nscript:alert(document.domain)//"],
  ["a control character before javascript:", "\x01javascript:alert(document.domain)//"],
  ["a protocol-relative page", "//other.host/x"],
  ["a protocol-relative page after a space", " //other.host/x"],
  ["backslashes for slashes", "\\\\other.host/x"],
  ["an absolute page on another origin", "https://other.host/x"],
  ["an absolute page on another origin after a space", " https://other.host/x"],
  ["the source's host on another port", "//scenes.example.com:8443/x"],
  ["a data: page", " data:text/html,<script>alert(1)</script>"],
  ["a page that doesn't parse", " http://[/x"],
] as const) {
  test(`a frame doesn't open ${name}`, () => {
    for (const device of ["desktop", "phone"] as const) assert.equal(frameSrc(source, scene(page), device, "light"), undefined);
  });
}

test("a relative page opens on the source, with its query, the phone's query and the scheme", () => {
  assert.equal(frameSrc(source, scene("board.html?item=LIFE-767", "phone=1"), "phone", "dark"), "https://scenes.example.com/app/board.html?item=LIFE-767&phone=1&scheme=dark");
  assert.equal(frameSrc(source, scene("board.html", "phone=1"), "desktop", "light"), "https://scenes.example.com/app/board.html?scheme=light");
  assert.equal(frameSrc(source, scene("/root.html"), "desktop", "light"), "https://scenes.example.com/root.html?scheme=light");
  assert.equal(frameSrc(source, scene(" board.html"), "desktop", "light"), "https://scenes.example.com/app/board.html?scheme=light");
});

test("a dev server's page opens on its own address and port", () => {
  assert.equal(frameSrc("http://192.168.1.5:5173/", scene("harness/board.html"), "desktop", "dark"), "http://192.168.1.5:5173/harness/board.html?scheme=dark");
});
