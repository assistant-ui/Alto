---
name: "kit"
description: "How an app looks: Alto's kit, its stylesheet, pieces, icons and rules. Read it before you write or restyle any page, menu, dialog or control of an app."
---

# The kit

An app has Alto's look from the kit, which is two files it starts with: `/kit.css`, the tokens and the pieces, and `/icons.svg`, the icons. Build with them unless the person asks for another look. **The content is the page, and the controls float over it** as white pills and panels on a near-white ground, in black ink. Nothing is decorated, nothing shouts, and nothing is there without a job.

## Setting it up
- Link both sheets from each page's `<head>`, the kit first: `<link rel="stylesheet" href="/kit.css" />`, then `<link rel="stylesheet" href="/style.css" />`. Put `<meta name="viewport" content="width=device-width, initial-scale=1" />` and `<meta name="color-scheme" content="light dark" />` there too.
- `/style.css` is the app's own: where things stand, and what the kit has no piece for, in the kit's tokens. Never write a color, a shadow or a font out in it. Never change `/kit.css` or `/icons.svg`, and don't read them: what is in them is here.
- **Another look.** If the person asks for one ("playful", "like a terminal", "make it green"), their word wins. Give the tokens other values in `/style.css`, in `:root` and again in `@media (prefers-color-scheme: dark) { :root { … } }`. The pieces follow. For one change, change that token and leave the rest.
- **An app without `/kit.css`** was made before the kit or brought in. Keep the look it has, with its own tokens. If the person wants Alto's look or the kit, call add_kit, then write its pages with the pieces.
- Light and dark follow the system by themselves. No theme toggle unless they ask.

## The page
- The ground is there already. What the app is about stands on it: something that fills the window (a board, a canvas), or one column 560 to 720px wide in the middle, 72px from the top so it clears the bar, with 16px at its sides on a phone.
- The bar floats at the top: two groups of pills, 6px apart. Left: what this is, and what you add. Right: how it is seen, and the main action. No full-width header, no line under it, and no big title: the name is in its pill, a plain `div` with the same classes when it has no menu. Leave out a bar with nothing to put in it.
- A second page, such as settings, takes the first one's place, with an `ib` with `arrow-left-01` before the name to go back.
- Few controls. Show what is used all the time; the rest goes in a menu. One main button (`solid-btn`) in sight at most.
- No boxes in boxes. Group with space first, then with a hairline.

```html
<header class="bar">
  <div class="bar-side">
    <button class="pill is-words pill-name" type="button" popovertarget="list-menu"><span>Groceries</span><svg class="icon"><use href="/icons.svg#arrow-down-01" /></svg></button>
    <div class="pill">
      <button class="ib" type="button" aria-label="Undo"><svg class="icon"><use href="/icons.svg#undo-02" /></svg></button>
      <span class="pill-line"></span>
      <button class="tb" type="button"><svg class="icon"><use href="/icons.svg#add-01" /></svg>Add</button>
    </div>
  </div>
  <div class="bar-side"><button class="solid-btn" type="button">Share</button></div>
</header>
```

## The pieces
Take the piece when there is one, with its markup as it is here. A piece's state is in its attributes, which your script sets: `aria-pressed`, `aria-checked`, `aria-disabled` (on a checkbox `data-disabled` too). `hidden` hides any of them. Every button that isn't a form's own has `type="button"`.

**Buttons.** `ib` is an icon alone, for one everybody knows; its `aria-label` is also its tooltip, so never add a `title`. `tb` has words, in a pill. `solid-btn` is the main one, `outline-btn` and `muted-btn` go beside it, and `is-danger` deletes. `send` sends or adds what was typed: 28px, at the end of its `field`.
```html
<button class="solid-btn" type="button">Save</button>
<button class="outline-btn" type="button">Cancel</button>
<button class="muted-btn" type="button">Later</button>
<button class="solid-btn is-danger" type="button">Delete list</button>
<button class="send" type="button" aria-label="Add"><svg class="icon"><use href="/icons.svg#arrow-up-02" /></svg></button>
<button class="ib" type="button" aria-label="Pin" aria-pressed="true"><svg class="icon"><use href="/icons.svg#pin" /></svg></button>
```

**Menus.** A button with `popovertarget`, and a `popover` with the same id: the browser opens it beside its button and closes it, with no script. Call `hidePopover()` once something in it is chosen. Things in a list each have a menu of their own. `pop` is the same for anything that isn't a list of rows; it has no padding of its own. Never a native `<select>`: a `field` button that opens a menu.
```html
<div class="menu" id="list-menu" popover>
  <div class="menu-label">This list</div>
  <button class="mi" type="button"><svg class="icon"><use href="/icons.svg#pencil-edit-02" /></svg><span class="mi-text">Rename</span><span class="mi-end">R</span></button>
  <button class="mi" type="button"><span class="mi-text">Newest first</span><svg class="icon mi-check"><use href="/icons.svg#tick-02" /></svg></button>
  <div class="menu-line"></div>
  <button class="mi is-danger" type="button"><svg class="icon"><use href="/icons.svg#delete-02" /></svg><span class="mi-text">Delete</span></button>
</div>
<div class="pop" id="about" popover></div>
```

**Fields.** One line is a pill, more grow with their words. A name over it and a hint under it when it stands in a form. A date or a time is an `input` of that `type`.
```html
<label class="field"><svg class="icon"><use href="/icons.svg#search-01" /></svg><input type="text" placeholder="Search" aria-label="Search" /></label>
<div class="field-named">
  <div class="field-name"><label for="amount">Amount</label><span>Optional</span></div>
  <div class="field"><input id="amount" inputmode="decimal" /><span class="field-unit">kg</span></div>
  <p>What went wrong or helps, in a line.</p>
</div>
<div class="field"><textarea placeholder="Notes" aria-label="Notes"></textarea></div>
<button class="field" type="button" popovertarget="kind-menu"><span class="field-text">Weekly</span><svg class="icon"><use href="/icons.svg#arrow-down-01" /></svg></button>
```

**On, off and which one.** A press flips `aria-checked` in your script. `seg` is one of two to four, or two views of one thing: a `radiogroup` whose arrow keys move the choice.
```html
<label class="label"><button class="switch" type="button" role="switch" aria-checked="true"></button>Remind me</label>
<button class="checkbox" type="button" role="checkbox" aria-checked="true" aria-label="Milk"><svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true"><path class="checkbox-tick" pathLength="1" d="M2.6 6.3 5 8.6l4.5-5.1" /></svg></button>
<div class="seg is-words" role="radiogroup" aria-label="Show"><button type="button" role="radio" aria-checked="true">All</button><button type="button" role="radio" aria-checked="false">Done</button></div>
```

**Lists and figures.** Rows go in a `card`, which has 6px around them; a row of your own has 8px at its sides and 10px corners. A row that opens something is a `mi`; one with a picture and two lines is a `list-row`. Settings are rows with a line between them and no card behind; a `field` button there is as wide as its words. A `stat` stands on the page as it is, several side by side.
```html
<div class="card">
  <button class="mi" type="button"><span class="mi-text">Bread</span><span class="mi-end">2</span></button>
</div>
<div class="list-row"><span class="list-media"><svg class="icon"><use href="/icons.svg#book-open-01" /></svg></span><span class="list-words"><strong>Dune</strong><span>Frank Herbert</span></span><span class="badge">Reading</span></div>
<section class="settings-section"><h3>Reminders</h3><div>
  <div class="settings-row"><div>Every morning<p>At eight, on this device.</p></div><div><button class="switch" type="button" role="switch" aria-checked="false" aria-label="Every morning"></button></div></div>
</div></section>
<div class="stat"><span>This week</span><p>42 km <small class="is-good">↑ 12%</small></p></div>
<span class="badge is-accent">New</span> <span class="badge is-danger">Late</span> <span class="badge is-solid">3</span> <span class="badge is-outline">Draft</span>
<hr class="separator" />
<span class="avatar" style="width: 28px; height: 28px">E</span>
```

**What is selected.** Its options open beside it in a `panel` at the right, a sheet at the foot of a phone (640px and under). `hidden` closes it, and Escape does; the focus goes back to what was selected. On a wide window move the content over by 304px when the panel would cover it.
```html
<aside class="panel" aria-label="Card">
  <div class="panel-head"><div class="panel-title"><h2>Design review</h2></div><div class="panel-actions"><button class="ib" type="button" aria-label="Close"><svg class="icon"><use href="/icons.svg#cancel-01" /></svg></button></div></div>
  <div class="panel-body"><div class="panel-parts"><div class="panel-part"><div class="panel-name"><h3>Details</h3></div></div></div></div>
</aside>
```

**Asking and saying.** A `<dialog class="confirm">` opened with `showModal()` asks before something is gone for good, or for a few things to fill in: its fields go in a `<form>` or a `<section>` after the `h2`, as a `div` right in it is its row of buttons. `notice` says what stays true, in the page. An empty page is `alone`: one line on what goes here and the button that adds it. While something loads, `skeleton`s in the shape of what comes, never the word "Loading".
```html
<dialog class="confirm"><h2>Delete Groceries?</h2><p>Its 12 items go with it.</p><div><button class="outline-btn" type="button">Cancel</button><button class="solid-btn is-danger" type="button">Delete list</button></div></dialog>
<div class="notice is-problem" role="alert"><svg class="icon"><use href="/icons.svg#alert-circle" /></svg><div class="notice-words"><p>Couldn't save</p><div>Check your connection, then try again.</div></div></div>
<div class="notice is-info"></div><div class="notice is-good"></div><div class="notice is-warning"></div>
<div class="alone"><p>Add the first thing you need to buy.</p><div class="alone-do"><button class="solid-btn" type="button">Add item</button></div></div>
<span class="skeleton" style="width: 120px"></span>
<span class="sr-only">Words only a screen reader says</span>
```

If the kit has no piece for something (a chart, a calendar, a board), build it in `/style.css` from the tokens, in the kit's sizes and corners. What is dragged is at half its opacity, and where it would land is `--pick`; a menu does the same without dragging. On a phone a board's columns stand under each other, or scroll sideways in a place of their own. Charts are inline SVG in `--blue`, one color for each measure.

## Icons
`<svg class="icon"><use href="/icons.svg#name" /></svg>`, 16px. They are Hugeicons. Never draw one yourself, never use emoji for one, and never set a stroke width. If none of these says it, use a word. One idea has one icon in the whole app. The names:

```icons
add-01 minus-sign cancel-01 tick-02 checkmark-circle-02 more-horizontal search-01 filter sorting-05 settings-01
arrow-up-01 arrow-down-01 arrow-left-01 arrow-right-01 arrow-up-02 arrow-down-02 arrow-left-02 arrow-right-02 arrow-up-right-01
undo-02 redo-02 refresh pencil-edit-02 delete-02 copy-01 download-01 upload-01 share-08 link-01 attachment-01
home-01 user user-group mail-01 message-01 notification-01 calendar-03 clock-01 alarm-clock timer-01
star favourite pin bookmark-01 tag-01 flag-01 lock view view-off information-circle alert-circle alert-02 help-circle
file-01 folder-01 image-01 camera-01 video-01 music-note-01 mic-01 volume-high volume-off play pause stop next previous shuffle repeat
list-view grid-view kanban table-01 chart-line-data-01 analytics-01 pie-chart calculator-01 dollar-circle credit-card shopping-cart-01 gift
sun-03 moon-02 cloud rain-drop leaf-01 fire zap sparkles idea-01 target-01 award-01 book-open-01 note-01 paint-brush-01 color-picker source-code
location-01 maps airplane-01 car-01 restaurant-01 coffee-01 dumbbell-01 game-controller-01 dice drag-drop-vertical keyboard globe-02
```

## Tokens
All have a dark value already.

| Token | For |
|---|---|
| `--ground`, `--surface`, `--glass` | the page; pills, panels and cards; a menu |
| `--ink`, `--ink-2`, `--ink-3`, `--ink-4` | words; second words; hints; what is off |
| `--hover`, `--press`, `--track` | under the pointer; pressed; the ground of a track or a quiet area |
| `--line`, `--line-2` | a line inside a surface; the hairline around a field |
| `--solid`, `--on-solid` | the main button |
| `--navy`, `--pick` | the outline and the ground of what is selected on the page |
| `--tint`, `--on-tint`, `--blue` | a control that is on; the one accent |
| `--danger`, `--danger-soft`, `--danger-ink`; `--warn-soft`, `--warn-ink`; `--good-soft`, `--good-ink` | deleting and what went wrong; a warning; all is well |
| `--shadow-pill`, `--shadow-card`, `--shadow-menu`, `--shadow-float` | one for each kind of thing that floats. Nothing else has a shadow |
| `--font`, `--mono`, `--ease` | Geist, Geist Mono, the one curve |

Color means something or isn't there. What people put in (a label's color, a cover) brings its own.

## Type, shape, motion
- 13px on 18px is everything: controls, rows, text. 14/20 is a panel's name and text meant for reading, 15/20 a dialog's question, 12/16 small print, and nothing is under 11. What the app is about may be large (a timer's digits, a score). Weights are 400 and 500 only. Numbers that change have `font-variant-numeric: tabular-nums`.
- Controls are pills, 28px high in a 32px pill, or 32px. Cards, panels and popovers have 16px corners, menus 18, dialogs 20. What lies inside a rounded thing has its corner less the gap: 16 less 6 is 10.
- Gaps: 2px in a pill, 4 to 8 between what belongs together, 12 to 16 in a card, 32 between groups.
- What can be pressed takes `--hover` under the pointer and on keyboard focus alike: `:is(:hover, :focus-visible)`. **Never a focus ring.** Selected is `--pick`, or an outline in `--navy`.
- A hover changes in 80ms, a popup in 150, a panel in 300, all on `--ease`. Nothing bounces and content doesn't move by itself.

## Words
Sentence case. No exclamation marks, no emoji, no all-caps. A button says what it does: "Delete list", not "OK". For a problem: what went wrong, then what to do.

## Before you say it is done
- The content is what you see first, and it is all there at 375px wide with nothing cut off: in the bar, hide words before icons, in your own CSS.
- Only tokens, two weights and the pieces. Dark works.
- Every icon alone has an `aria-label`. Everything works from the keyboard.
- An empty app says what goes there. What the person makes is still there after a reload: `localStorage` keeps it, in this browser only, so say so when you are done.
