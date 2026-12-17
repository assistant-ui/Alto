---
name: "base-design"
description: "Use when designing or building UI, mockups, pages or components in the Base design system (Assistant UI's Base / appOS look): tokens, type, radii, density, motion and rules."
---

# Base design system

Base is a quiet, monochrome, tone-driven system for AI app interfaces (chat, composer, menus, attachments, citations, settings). Reference showcase: https://base-omega-six.vercel.app/ (sections: Primitives, Components, UI SDK, Pages, Motion, Scenes, Icons, Type, Tokens, Rules).

The feel: near-white grey ground, white raised surfaces, black ink, pill controls, big soft panel corners, almost no shadow, no bold, no colour except a single blue accent and semantic red/green.

## In a dev app
A dev app is plain HTML, CSS and ES modules with no build step and nothing loaded from another site. This section wins over the rest of this page there.
- Build every dev app with Base by default. If the person asks for another style (playful, brutalist, retro, a brand's colours, "like a terminal"), their word wins: change the tokens first (colours, font, radius), then whatever else the style needs, and keep the states every control has, the spacing scale and both themes. If they ask for one change ("make it green", "square corners"), change that token and leave the rest as Base.
- The look is the appOS layer, and these are its tokens. Every dev app's /style.css starts with them; the html and React templates write them. read_file /style.css first. If it has them, keep their names and values: a restyle changes values, not names. If there is no /style.css, or it doesn't have them (an empty or imported app), put this block at its top and link it from each page's `<head>` with `<link rel="stylesheet" href="/style.css" />`, a React app's too (its CSS is a file the page links, not an import). A token you add goes in both blocks. Where Base's tables below differ (its palette, radii, sizes, Geist), these win.

```css
/* appOS's look: its colours, corners and type. Change any of it. */
:root {
  color-scheme: light dark;

  /* Colours. The second set, below, is for dark. */
  --bg: #ffffff;
  --fg: #171717;
  --muted: #686868;
  --ink-subtle: #737373;
  --border: #e6e6e6;
  --line: #eeeeee;
  --fill: #f3f3f3;
  --hover: #0000000d;
  --solid: #303030;
  --accent: #1f8ae6;
  --success: #047857;
  --danger: #701315;
  --danger-soft: #fdeded;

  /* Corners. */
  --radius-xs: 5px;
  --radius-sm: 7px;
  --radius-md: 10px;
  --radius-lg: 16px;
  --radius-xl: 20px;
  --radius-full: 9999px;

  /* Type: two families, three weights, four sizes. */
  --font-sans: -apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", system-ui, sans-serif;
  --font-mono: ui-monospace, "SF Mono", Menlo, Consolas, monospace;
  --weight-medium: 400;
  --weight-bold: 450;
  --weight-extra-bold: 500;
  --text-caption: 12px;
  --text-ui: 13px;
  --text-body: 14px;
  --text-title: 24px;
}

@media (prefers-color-scheme: dark) {
  :root {
    --bg: #0a0a0a;
    --fg: #ededed;
    --muted: #8f8f8f;
    --ink-subtle: #a3a3a3;
    --border: #262626;
    --line: #262626;
    --fill: #1a1a1a;
    --hover: #ffffff14;
    --solid: #ededed;
    --accent: #3b8eff;
    --success: #34d399;
    --danger: #ff6369;
    --danger-soft: #ff63691a;
  }
}
```

- The theme follows the system only. No theme toggle, no `data-theme`, nothing stored.
- Icons are inline SVG drawn in the Hugeicons style (24px viewBox, stroke 1.5, round caps and joins, `currentColor`), not its packages. Charts are inline SVG too, coloured with the tokens: Diagrammatic can't be loaded.
- An app is product UI: use the compact density. The font is the system's, as in the tokens.
- "Building components (code)" describes Base's own React code and does not apply here.
- The app has to work at 375px wide.

## Priority of rules
1. The **Hard rules** below (from RULES.md) win over everything.
2. Then the **Design rules**.
3. Then token values. Never hard-code a value a token covers: always `var(--name)`.

## Hard rules
1. No blue focus rings, ever. Focus is shown with tone: the hover look, or a slightly darker border on inputs. Nothing more.
2. No font weight above 500 anywhere. Where a source design uses 600, draw 500.
3. Every one-line control (button, select, input, tab, segmented item, tooltip, toolbar) is a full pill, 32px tall or 28px where tight.
4. Same job = same look = same radius in every component. A Select trigger matches the DropdownMenu trigger (fill, height, weight, chevron). Accordion/Collapsible rows share chevron and text rules.
5. Segmented control: no shadow; selected item is a white thumb on a grey track.
6. Density belongs to the component, not the page. No density switcher.
7. Selected text: light see-through blue (`--selection`), text keeps its colour.
8. Motion: state changes ease; popups grow from their trigger and leave faster than they came; chevrons and panel heights share one curve. Buttons never bounce, a press is a small quick give. Respect reduced motion.
9. Anything clickable shows `cursor: pointer`. Every icon button has a tooltip.
10. Glass / floating glass is an option, never a default look.
11. Errors: dark red text on a light red ground, everywhere (toasts, fields, failed output, destructive buttons). Stop buttons are red.
12. Popup menus hold rows close: 4px panel padding.
13. Icon button with a badge sits on the light blue ground. Timeline dots are the blue. Tokens in a token input are blue mentions, not grey chips.
14. Top bar is glass tinted the colour of the page beneath it.

## Design rules
- **Depth from tone, not shadow.** Only floating things (dialog, menu, popover) get `--shadow-overlay`.
- **One primary button per view.** Everything else is outline or ghost.
- **Field colours** (`--field-*`) are for media frames and generated critters only, never text, buttons or card fills.
- **Type:** Geist (fallback Albert Sans). Weights 400 and 500 only. 500 is for small text: labels, buttons, headings up to 24px. Anything larger (display, headline, lead) and all body text is 400. Note: the type tokens currently encode 500 for display/headline/lead; the rule wins, so set those to 400.
- **Light and dark must both work.** Follow system until the user picks; store the pick in localStorage, set `data-theme` on `<html>`. Showcase toggles theme with the D key (ignored while typing).
- **Copy:** sentence case, no exclamation marks, no emoji, no all-caps. Button labels start with a verb, 2 to 4 words ("Upload files", "Manage usage").
- **Icons:** Hugeicons free stroke set (`@hugeicons/react`, `@hugeicons/core-free-icons`), stroke width 1.5, `currentColor`, 16px inside controls and rows. Never hand-draw icons or mix sets.
- **No logo.** Set "Base" in plain type.

## Radii
Short scale only, no in-between values:
- `--radius-sm` 8px, `--radius-md` 12px, `--radius-lg` 16px, `--radius-xl` 24px (media frames, largest surfaces)
- `--radius-menu` 25px (16px compact): every content panel: menu, dropdown, popover, search dialog, dialog, header panel, cards, notes, composer
- `--radius-full` 999px: all controls
- Highlighted rows inside a panel (menu items, search results, sidebar rows): `calc(var(--radius-menu) - var(--pad-panel))` so nested corners stay concentric.

## Sizes and density
Every text control is `--control-lg` tall; icon-only buttons are `--control-sm`. Set heights with tokens, never with vertical padding.

| Token | Comfortable (default) | Compact (`.base-compact`) |
|---|---|---|
| --control-sm | 34px | 24px |
| --control-lg | 44px | 28px |
| --thumb-height | 36px | 24px |
| --nav-height | 60px | 40px |
| --radius-menu | 25px | 16px |
| --pad-panel | 8px | 6px |
| --pad-row-y / -x | 8 / 16px | 4 / 8px |
| --pad-control-x | 16px | 10px |
| --pad-card | 20px | 12px |
| --pad-dialog | 32px | 20px |
| --pad-inset | 24px | 12px |
| --pad-snug | 16px | 10px |
| --gap-stack | 12px | 6px |
| --text-ui | 14px | 13px |
| --text-input | 16px | 13px |
| --text-title-sm | 18px | 14px |
| --text-title | 24px | 16px |
| --switch-width / height | 40 / 24px | 28 / 16px |

Comfortable suits marketing pages and standalone primitives. Compact is for app components: settings rows, sidebars, message composer, account menu. Put `base-compact` on the component root, and on its popup too when the popup renders outside that root. Primitives inherit; never give a primitive its own density. When creating a component, state which density it is.

Other sizes: `--menu-width` 275px, `--dialog-width` 576px, `--critter-size` 96px.

## Spacing
`--space-1` 4, `-2` 8, `-3` 12, `-4` 16, `-5` 20, `-6` 24, `-8` 32, `-10` 40, `-16` 64, `-24` 96, `-32` 128 (px).

## Colour (light / dark)
| Token | Light | Dark |
|---|---|---|
| --bg | #f9f9f9 | #131313 |
| --surface | #f3f3f3 | #222222 |
| --surface-raised | #ffffff | #303030 |
| --surface-dialog / -menu | #ffffff | #212121 |
| --surface-glass | rgba(243,243,243,.8) | rgba(48,48,48,.75) |
| --ink-strong | #000000 | #ffffff |
| --ink | #0d0d0d | #ffffff |
| --ink-secondary | #5d5d5d | #cdcdcd |
| --ink-tertiary | #8f8f8f | #afafaf |
| --primary | #0d0d0d | #ffffff |
| --primary-hover | rgba(0,0,0,.8) | rgba(255,255,255,.8) |
| --on-primary | #ffffff | #0d0d0d |
| --fill-hover | rgba(0,0,0,.05) | rgba(255,255,255,.1) |
| --fill-muted | rgba(0,0,0,.1) | rgba(255,255,255,.15) |
| --border | rgba(0,0,0,.1) | rgba(255,255,255,.15) |
| --border-subtle | rgba(0,0,0,.05) | rgba(255,255,255,.05) |
| --border-faint | rgba(0,0,0,.02) | rgba(255,255,255,.02) |

Shared: `--overlay` rgba(32,32,32,.91) with `--overlay-border` rgba(255,255,255,.22) and `--on-overlay` #fff (tooltips, dark chips); `--scrim` rgba(0,0,0,.5); `--accent-periwinkle` #bac1d3 / `--on-accent` #151515; `--selection` color-mix(oklch(62.3% .214 259.815) 18%, transparent) (25% of oklch(70.7% .165 254.624) in dark).

Field colours (media frames and critters only): butter #f9eda1, coral #ec9b80, sky #58b8f4, orchid #d378d8, mist #c7e8fb.

Semantic (appOS layer): accent #1f8ae6, accent-soft #edf2fd (hover #e1e9fb), accent-ink #143680, accent-pale #a7d7fb; success #10b981 / ink #047857; danger-soft #fdeded (hover #fbdfdf) / danger-ink #701315; highlight #931cef.

## Typography tokens
Font stack: `"Geist", "OpenAI Sans", "Albert Sans", system-ui, sans-serif`. Chat bubbles use the system font (`--type-bubble` 400 16/20).

| Token | Size / line | Tracking | Weight to use |
|---|---|---|---|
| display | 80/88 | -0.02em | 400 |
| headline | 64/76 | -0.02em | 400 |
| headline-sm | 48/1.2 | -0.02em | 400 |
| lead | 36/44 | -0.02em | 400 |
| title | 24/32 | -0.01em | 500 |
| title-sm | 18/24 | -0.01em | 500 |
| body-lg | 24/32 | 0 | 400 |
| body | 16/24 | 0 | 400 |
| body-sm | 14/20 | 0 | 400 |
| caption | 12/16 | 0 | 400 |
| label | 14/14 | -0.01em | 500 |
| label-strong | 14/20 | 0 | 500 |

Keyboard hints (Kbd) are small grey pills (⌘N, ⌥Space); shown right-aligned in menu rows in `--ink-tertiary`.

## Shadows and blur
- `--shadow-overlay`: 0 20px 25px -5px rgba(0,0,0,.1), 0 8px 10px -6px rgba(0,0,0,.1): dialogs, menus, popovers only
- `--shadow-float`: 0 4px 18px rgba(0,0,0,.1); `--shadow-halo`: 0 4px 36px rgba(0,0,0,.1)
- `--shadow-thumb`: 0 9px 4.5px rgba(0,0,0,.01), 0 2px 2.5px rgba(0,0,0,.06)
- Blur: `--blur-overlay` 10px, `--blur-glass` 140px; motion blurs 2px (swaps), 3px (text rising, toast in), 8px (cleared words streaking out), 4px (behind glass)

## Motion
Durations: stagger 40ms, micro 80ms, quick 150ms, fast 250ms, medium 350ms, slow 400ms, very-slow 500ms.
Easing: default `cubic-bezier(.22, 1, .36, 1)` (smooth-out); `cubic-bezier(.215, .61, .355, 1)` (out); ease-in-out for symmetric moves. Bounce curves exist for playful scenes only, never buttons.
Distances: 4, 6, 8, 12, 30px.
Patterns: popups scale/fade in from trigger origin, exit faster; text and icon swaps cross-fade with a 2px blur; skeleton to content uses the same; toasts rise in with 3px blur. All off under `prefers-reduced-motion`.

## appOS layer (inside product UI)
App chrome components use the `--os-*` tokens: system font stack (SF Pro / Segoe UI Variable), 13px UI text (`--os-type-ui` 400 13/18), 14px body, mono 12/18 for code; controls 32px (`--os-control`), 28px small; bars 36px, headers 40px; radii 5/7/10/16/20/32px; lines #eeeeee / #e6e6e6, focused line #c7c7c7; ink #171717 / #444 / #686868 / #8f8f8f; placeholder #c7c7c7; ground #fcfcfc, sunken #f7f7f7. Disabled is 50% opacity. Shadows are hairline-ringed and layered (e.g. menu: 0 0 0 1px #00000008, 0 2px 4px #00000008, 0 8px 24px #00000014). Hard rules still apply (no 600, no focus ring).

## Component patterns to match
- **Menu:** white panel, `--radius-menu`, `--shadow-overlay`, 4px padding, 16px icons left, label in `--ink`, shortcut or meta right in `--ink-tertiary`, hairline separators, disabled rows greyed with a "Coming soon" meta, submenu chevron right. Account row: avatar initial + name + plan.
- **Status dot:** tiny solid dot + label (online green, offline grey, new/accent blue, failed red, ink black).
- **Badge:** small pill, grey for neutral (Draft, Beta, Read only), red-tinted for Failed, blue for New.
- **Attachment:** pill/tile with file-type icon and name, remove button, uploading spinner state, error state with a tooltip reason ("File is larger than 25 MB").
- **Inline citation:** small numbered pill after the sentence, linking to the source.
- **Link preview:** card with source label, title link, one-line description.
- **Learn more link:** text + chevron, no underline.
- **Tile:** square-ish button with icon and label (Page, Slides, Sheet).
- **Color mode picker:** System / Light / Dark segmented thumbnails.
- **Critter / Gradient:** generated from a text seed via seeded random, so the same seed always gives the same output; interactive versions are an option on the same component.
- **Charts:** drawn with Diagrammatic (Column, Line, Area) coloured via `--dg-*`, never hand-drawn SVG.

## Building components (code)
- React 19, UI SDK for behaviour, Hugeicons for icons. No other UI, styling or icon library (exceptions: `@paper-design/shaders-react` for the Orb only, `diagrammatic` for charts, `shiki` core for code highlighting with github-light).
- Named function exports; accept `className` and merge with `cx`.
- Stateful components support controlled (`value` + `onChange`) and uncontrolled (`defaultValue`).
- Keep UI SDK's roles, aria and keyboard handling; do not add your own `role` on top.
- Change token values in `tokens.json` then `npm run tokens`, never in a component.

## Checklist before handing off
- [ ] No weight above 500; anything over 24px is 400
- [ ] No focus rings; no shadows except floating overlays
- [ ] Controls are pills at token heights; panels use `--radius-menu`; nested rows concentric
- [ ] One primary button; others outline/ghost
- [ ] Density chosen and applied at component root (and portal popup)
- [ ] Works in light and dark
- [ ] Hugeicons at 1.5 stroke, 16px in controls; every icon button has a tooltip
- [ ] Sentence-case copy, verb-first buttons, no emoji or exclamation marks
- [ ] Errors are dark red on light red; stop is red
- [ ] Motion eases, no bouncing buttons, reduced motion respected
