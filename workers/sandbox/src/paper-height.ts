/**
 * How high <main> is on paper, for a page that has alto-ui's print.css; 0 for any other. Alto prints a frame as high as
 * its page said ahead of the print, and on paper long code and wide tables wrap, which scroll sideways on the screen. So
 * a copy of <main>, in what holds it, is laid out as wide as A4 with 1 cm margins, under the page's own styles as they
 * are on paper. It is in a shadow root, for one task: never drawn, and the page's own selectors, radio buttons and
 * anchors don't meet it. Only 100vw is replaced with the paper width. The vh unit refers to the screen window here
 * and to the whole frame in print, so override vh lengths that size the page in @media print.
 *
 * Runs inside the agent. Kept free of imports, as the agent is: it is stringified.
 */
export function paperHeight(): (main: Element) => number {
  const width = "718px";
  // What would load, run or play again: an empty box as large stands for it.
  const boxed = (el: Element) => el.localName.includes("-") || el.matches("iframe, object, embed, video, audio, source, input[type=image], script, style, link, meta, [is]");
  /** CSS without what it would load again. A browser leaves out a line with `no-url(`, which is nothing it knows. */
  const unloaded = (css: string) => css.replace(/\burl\((?!["']?data:image)|\bimage-set\(/gi, "no-$&");
  let was = "";
  let paper: CSSStyleSheet;
  /** alto-ui's type sizes for a phone (styles.css), which a sheet this narrow has too. */
  let narrow = "";
  /** The rules of a stylesheet in use. One from another site can't be read. */
  const rules = (sheet: CSSStyleSheet) => {
    try {
      return sheet.disabled ? [] : [...sheet.cssRules];
    } catch {
      return [];
    }
  };
  const css = (sheet: CSSStyleSheet): string =>
    `@media ${sheet.media.mediaText || "all"} {${rules(sheet).map((rule) => (rule instanceof CSSImportRule && rule.styleSheet ? css(rule.styleSheet) : rule.cssText)).join("\n")}}`;
  /** The @media rules among these, with those in a layer or an import. */
  const medias = (list: CSSRule[]): CSSMediaRule[] =>
    list.flatMap((rule) => (rule instanceof CSSMediaRule ? rule : rule instanceof CSSGroupingRule ? medias([...rule.cssRules]) : rule instanceof CSSImportRule ? medias(rules(rule.styleSheet!)) : []));
  const find = (media: CSSMediaRule, what: (rule: CSSStyleRule) => unknown) => ([...media.cssRules] as CSSStyleRule[]).find((rule) => rule.selectorText && what(rule));
  /** Has the page's styles as they are on paper in `paper`. False without print.css, which names what is around <main>. */
  const read = () => {
    const sheets = [...document.styleSheets, ...document.adoptedStyleSheets];
    const queries = medias(sheets.flatMap(rules));
    if (!queries.some((m) => m.media.mediaText === "print" && find(m, (rule) => rule.selectorText.includes(":has(main)")))) return false;
    const text = sheets.map(css).join("\n");
    if (text !== was) {
      paper = new CSSStyleSheet();
      // The copy of <html> is no `:root` in there. This counts as much. And `speech` never holds, as `screen` doesn't on paper.
      const there = unloaded(text).replaceAll("100vw", width).replaceAll(":root", ":where(html):only-child");
      const onPaper = there.replace(/@media [^{]+/g, (query) => query.replace(/\bprint\b/g, "all").replace(/\bscreen\b/g, "speech"));
      paper.replaceSync(`${onPaper} * { transition: none !important; animation: none !important; content-visibility: visible !important }`);
      narrow = queries.map((m) => find(m, (rule) => rule.selectorText === ":root" && rule.style.getPropertyValue("--body-size"))?.style.cssText).find(Boolean) ?? "";
      was = text;
    }
    return true;
  };
  return (main) => {
    const host = document.createElement("div");
    try {
      if (!read()) return 0;
      // Made in a document of its own, where nothing loads or runs. A text box's copy has its words too.
      const blank = document.implementation.createHTMLDocument("");
      const inner = blank.importNode(main, true);
      const copies = inner.querySelectorAll("*");
      main.querySelectorAll("*").forEach((el, i) => {
        if (el instanceof HTMLImageElement && el.naturalWidth) {
          // As large as the picture, by its own styles: loaded again it would come too late. Without `alt` and with `overflow`, or Chromium makes room for the words.
          const img = copies[i] as HTMLImageElement;
          img.removeAttribute("alt");
          Object.assign(img.style, { overflow: "hidden", aspectRatio: `${el.naturalWidth} / ${el.naturalHeight}` });
          if (!img.hasAttribute("width") && !img.hasAttribute("height")) img.width = el.naturalWidth;
        }
        // Its size is its own; what is in it could load.
        if (el.localName === "svg") copies[i]!.replaceChildren();
        if (!boxed(el)) return;
        const { display, position, float, margin } = getComputedStyle(el);
        const size = el.getBoundingClientRect();
        const box = blank.createElement("div");
        box.style.cssText = `display: ${display === "inline" ? "inline-block" : display}; position: ${position}; float: ${float}; margin: ${margin}; width: ${size.width}px; max-width: 100%; height: ${size.height}px`;
        copies[i]!.replaceWith(box);
      });
      let page: HTMLElement = inner as HTMLElement;
      for (let el = main.parentElement; el; el = el.parentElement) {
        const outer = boxed(el) ? blank.createElement("div") : blank.importNode(el, false);
        outer.append(page);
        page = outer;
      }
      blank.body.replaceChildren(page);
      // In the page it would load what these name.
      for (const el of blank.querySelectorAll('svg, [src], [srcset], [background], [style*="("]'))
        for (const attr of el.attributes) attr.value = /^(src|srcset|background)$/.test(attr.name) ? "" : unloaded(attr.value);
      host.style.cssText = `all: initial; position: fixed; visibility: hidden; width: ${width}`;
      const root = host.attachShadow({ mode: "closed" });
      root.adoptedStyleSheets = [paper];
      root.append(page);
      document.documentElement.append(host);
      return Math.max(...["", narrow].map((sizes) => ((page.style.cssText += sizes), inner.scrollHeight)));
    } catch {
      return 0;
    } finally {
      host.remove();
    }
  };
}
