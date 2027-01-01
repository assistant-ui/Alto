import { createCn } from "cn/config";
import "../input/first-press";

/**
 * Class names joined, later Tailwind classes winning. The theme's text-11, text-13, text-15 and type tokens (text-caption, -meta,
 * -body, -message, -title, -heading) are font sizes; its layout tokens are spacing (px-gutter, h-bar, h-control…) and
 * radii (rounded-control, -surface, -bubble), so h-7 then h-control keeps only h-control. The shell's own shadows are
 * named too, or a menu had shadow-md with shadow-kit-menu, and the sheet's order picked.
 * Marked pure: an app that takes only a hook from a module with an old component in it (alto-ui/live) leaves it out.
 */
export const cn = /* @__PURE__ */ createCn({
  extend: {
    theme: { spacing: ["gutter", "gutter-read", "bar", "subbar", "row", "item", "control", "control-lg"], radius: ["control", "surface", "bubble"], shadow: ["kit-menu", "kit-pill", "menu", "dialog", "thumb"] },
    classGroups: { "font-size": [{ text: ["11", "13", "15", "caption", "meta", "body", "message", "title", "heading"] }] },
  },
});
