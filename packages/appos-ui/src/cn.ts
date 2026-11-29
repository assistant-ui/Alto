import { createCn } from "cn/config";

/**
 * Class names joined, later Tailwind classes winning. styles.css's text-11, text-13 and type tokens (text-caption, -meta,
 * -body, -message, -title, -heading) are font sizes; its layout tokens are spacing (px-gutter, h-bar, h-control…) and
 * radii (rounded-control, -surface, -bubble), so h-7 then h-control keeps only h-control.
 */
export const cn = createCn({
  extend: {
    theme: { spacing: ["gutter", "gutter-read", "bar", "subbar", "row", "item", "control", "control-lg"], radius: ["control", "surface", "bubble"] },
    classGroups: { "font-size": [{ text: ["11", "13", "caption", "meta", "body", "message", "title", "heading"] }] },
  },
});
