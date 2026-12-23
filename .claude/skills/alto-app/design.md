# The design system

The look of Alto apps, as a kit: `packages/ui/src/kit`. The Kit app shows every piece live, and `apps/kit/src/examples/` is
their code to start from. **The content is the page. The controls float over it** as white
pills and panels on a near-white ground, in black ink, with navy for what is selected. Nothing is decorated, nothing
shouts, and nothing on screen is there without a job.

```tsx
import "alto-ui/kit.css";                                      // once, or @import it at the top of the app's styles.css
import { Confirm, Icon, IconButton, Item, Menu } from "alto-ui/kit";
```

Use the kit's component or class when there is one, and its tokens for everything else. A color, shadow or font written
out in an app's CSS is a mistake. Don't mix in `alto-ui` (its Button, Dialog...) or Tailwind classes in an app: that is
the older look, and an app's build makes no utilities. Its modules without one (`alto-ui/live`'s `useCanWrite`, `keys`,
`clipboard`, `ago`) are fine.

Alto's shell (`workers/dashboard`) is the one place styled with Tailwind: utilities in its class names over a theme of
its tokens, looks it shares as constants in `src/components/looks.ts` (a look used twice moves there), and no stylesheet of its own besides
`src/tailwind.css`. `workers/dashboard/DESIGN.md` says how. It still draws the kit's look, and uses the kit's components
and motion where it has them.

When a kit component doesn't fit somewhere, Alto's shell included, change the component (an option, a module of its
own the shell can load, as `alto-ui/kit/toasts` is); never copy its look.

When a style should match another one, add your selector to that rule's selector list rather than copying its lines,
and keep only what differs in a rule of its own.
Share a look one way, through a selector list or a shared class, never both: a shared class also brings every rule
written under it.

## The page

- **Ground.** The page is `--ground`. What the app is about stands on it: a canvas that fills the window, or one column up
  to 560 to 720px wide, 72px from the top so it clears the bar. A column that scrolls fades out under the bar
  (`mask-image: linear-gradient(transparent 16px, #000 60px)` on what scrolls), so no words show between the pills.
- **Bar.** `.bar` with two `.bar-side`s: 7px from the top, 8px from the sides, pills 6px apart. One with words is `.pill.is-words`, the
  words in a `span`. Left: what this is (its
  name, with its menu) and what you add. Right: view, the main action, Share. No full-width header and no line under it.
- **Panels.** Options for what is selected open beside it: `Panel`, 296px, at the right, and a sheet on a phone. It floats, so
  the page makes the room: a column moves over by 304px when it would be covered. In it, `.panel-part` is a group, named by a
  `.panel-name`, and `.panel-named` a field with its label. Words a person may want to copy get `user-select: text`.
- **Few controls.** Show what is used all the time. The rest goes in a menu, or appears with what it acts on once that is
  selected.

## Which piece

| To | Use |
|---|---|
| do something, with an icon everybody knows | `IconButton`, in a `.pill` with the ones it belongs with |
| do something that needs its word | `.tb` in a pill; `button.pill` on its own |
| do the one main thing in a dialog or an empty page | `.solid-btn`, one at most in sight; beside it `.outline-btn` or `.muted-btn` |
| delete or remove, in a dialog | `.solid-btn.is-danger`: dark red words on light red |
| send or add what was typed | `.send`, round, at the end of its field |
| choose from a list, or find the less used things | `Menu` with `Item`, `Sub`, `Line` |
| show anything else from a button | `Pop` |
| choose one of two to four | `Segments`; choices drawn another way are a `radiogroup` too, whose arrow keys are `alto-ui/keys`' `radioKeys` |
| choose one of more | `ChoiceField` |
| turn one thing on or off | `Switch`, in a `.panel-switch` label |
| type | `.field` around an `input` or a `textarea`, with `useDraft` when the words are the file's; `NumberField` for a number; `.field` around an `input type="time"` for a time |
| list things on the page | rows in a `.card` |
| ask before something is gone | `Confirm` |
| say what just went wrong, or is going on | `Toasts` |
| speak, or stop what is coming | `.send` with `AudioWave01Icon`; `.send.is-stop` with `StopIcon`, where Send was |
| say something new is behind a button | `IconButton` with `fresh` |
| show numbers | a chart from `diagrammatic`, in `Chart` from `alto-ui/kit/chart`: `Column`, `Line`, `Bar`, `Pie` with `inner`; `Sparkline` and `ProgressRing` on their own. Never drawn by hand, its colors are set, one measure to a chart |
| show how much happened on each day, over weeks | `ActivityGraph` from `alto-ui/kit/activity-graph`, with a count for each day |
| lay out an app with a sidebar, details or a drawer | `Panels` from `alto-ui/kit/panels`: `left`, `right`, `bottom`, and `headers`. It has the toggles, ⌘B ⌘I ⌘J, and sheets on a phone |
| go from place to place | `Sidebar` in `left` of `Panels`: pages with an icon in `nav`, then a `SidebarSection` for each kind of thing, its rows without icons, `SidebarGroup` for days, and `SidebarAccount` in `foot`. The open one is gray, not blue |
| go between what is open in a side panel | `TabStrip` in one of `Panels`' `headers`, its `add` the plus: an `IconButton`, or a `Menu` with one |
| open something under the row that was pressed | `Fold`, so it slides open. Never there at once |
| fill in a few things over the page | `Dialog`, its buttons in `foot`. For what can't be undone, `Confirm` |
| show code | `Code` from `alto-ui/kit/code`, always with its `language`; `CopyButton` beside anything else to copy. Never code in one color |
| show what an agent did on the way to its answer | `Trace` with a `TraceStep` for each thing: thinking, a tool, its sources. The title is a sentence that says how it went |
| show how long each step of a run took | `TraceWaterfall` with a span for each step |
| say something that stays true, in the page | `Notice`, its `tone` `info`, `good`, `warning` or `problem`. One at a time where you can |
| give an assistant a face | `Orb` from `alto-ui/kit/orb`, with its name as the `seed` and half its size as the `radius`. One large one to a page |
| put color behind a page, as a wallpaper | `Bg` from `alto-ui/kit/bg`, with its `name` (one of `BACKGROUNDS`, or any name) and `dark` for its dark look. It fills what it is put in. `motion` off holds it still. One to a page; `swatch` for a small picture of it |
| scroll a part of the page | `ScrollFade`, which fades an edge while there is more |
| let a person choose light or dark | `ThemeToggle` from `alto-ui/kit/theme`. Only where an app needs its own: without it an app follows the system |
| change an icon as it is pressed | `IconButton` with `swap` |
| show a person, people | `Avatar`, `AvatarGroup` |

Every icon button has a `label`, which is its tooltip. Give it its `shortcut` too. Never a native `<select>`, `alert` or
`title` attribute. Something that isn't built yet is left out; only if it was asked for by name is it an `Item` with `soon`.

If a piece is missing (there is no calendar for a date yet), build it in the app from the tokens. Once a second app needs it, move it to
the kit, with an example in `apps/kit`.

## Tokens

All have a dark value. The exact ones are at the top of `kit.css`.

| Token | For |
|---|---|
| `--ground`, `--surface`, `--glass` | the page; pills, panels, cards; a menu |
| `--ink`, `--ink-2`, `--ink-3`, `--ink-4` | text; second text; hints and icons that wait; disabled |
| `--hover`, `--press`, `--track` | under the pointer; pressed; the ground of a track |
| `--line`, `--line-2` | a line inside a surface; the hairline of a field or an outlined button |
| `--solid`, `--on-solid` | the main button |
| `--navy`, `--pick` | the outline and the ground of what is selected on the page |
| `--select` | words a person selected with the pointer. The kit sets it for the whole page |
| `--tint`, `--on-tint` | a control that is on |
| `--blue` | the one way out of a mode ("Done"). Rare |
| `--danger`; `--danger-soft`, `--danger-ink` | deleting; what went wrong |
| `--warn-soft`, `--warn-ink`; `--good-soft`, `--good-ink` | a `Notice` that warns, or says all is well |
| `--shadow-pill`, `-card`, `-menu`, `-float` | one for each kind of thing that floats. Nothing else has a shadow |

Color means something or isn't there: navy is selected, red is gone or wrong. People's content brings its own colors.

## Type

Geist, 400 and 500 only, never 600 or more, and Geist Mono for code (`--font`, `--mono`).

| Size / line | For |
|---|---|
| 13 / 18 | everything: controls, menus, rows, text |
| 14 / 20 | a panel's name (500), toasts, text meant for reading |
| 15 / 20 | a dialog's question (500) |
| 12 / 16 | labels over fields, small print. Nothing under 11 |

There are no big headings in an app's controls. Rank by place and ink, not by size. Numbers that line up or change have
`font-variant-numeric: tabular-nums`.

## Shape and space

- A control is 28px high inside a 32px pill, or a 32px field. Icons are 16 in them.
- Buttons and pills: 999px. Fields 10, toasts 12, panels, cards and popovers 16, menus 18, dialogs 20.
- **Corners share a center.** What lies inside a rounded thing has its corner less the gap: a menu's 18 less 6 is a row's
  12.
- Gaps are 2 in a pill, 4 to 8 between things that belong together, 12 to 16 inside a card, 32 between groups. Group with
  space first, then with a hairline. No boxes in boxes.

## States and motion

- Hover and keyboard focus look the same: the ground turns `--hover`. Style both, `:is(:hover, :focus-visible)`. **No focus
  ring**, and a field's border doesn't change when it is clicked.
- Selected on the page: a navy outline or the `--pick` ground. A control that is on: `--tint`.
- Disabled: `--ink-4` and `aria-disabled`, so the keyboard still reaches its tooltip.
- A popup comes in 150ms from what opened it and leaves in 80. A panel slides in 300ms. A hover changes in 80. All on
  `--ease`, with no bounce, and content never animates by itself. The kit turns motion off for who asked for less.
- What a press brings, a press takes away the same way: nothing appears or vanishes at once. A toast drops in in 250ms
  and fades up out in 150, where it was, so the next one doesn't jump. What opens in place, such as a section, a trace
  step or a closed `Notice`, folds in 220ms (`Fold`). What the page shows when it opens is simply there.
- The kit's small motions say one thing each, and only they may spring: `LikeButton`, `NumberPop` (a count that changed),
  `IconSwap` and `TextSwap` (copy and copied, save and saved), `LearnMore` (a link onward, its chevron an arrow on hover), `ShimmerText` (an assistant at work), `StreamingText` (its words as they arrive), `SkeletonReveal` with
  `Skeleton` (content loading), `TextReveal` (a page's first words, once), `GooeyPlus` (two to four things to add), `ErrorShake` (a field that
  can't take what was typed), `CardStack` (a pile of two to five cards), `AvatarGroup` (who is here). Use one
  where it tells something, and never two side by side.

## Words

- Sentence case. No exclamation marks, no emoji, no all-caps.
- A button says what it does: "Move to Trash", not "OK". Its dialog asks that: "Move Plan to Trash?"
- What went wrong, then what to do: "Offline. Keep this tab open so changes save."
- "Loading" needs no words when it is short: the kit's spinner.
- Name things as people do: "the assistant", not a model's or a company's name.

## Icons

Hugeicons, from `@hugeicons/core-free-icons`, which the repo has. Never draw one and don't bring in another set.

```tsx
import { Delete02Icon } from "@hugeicons/core-free-icons";
<IconButton icon={Delete02Icon} label="Remove" />   // the same for Item, Segments...; alone: <Icon name={Delete02Icon} />
```

The kit sets their size (16). Their line stays as it comes: never set a `strokeWidth`, or `stroke-width` in CSS, on one, to
make it bolder or for any other reason. One idea has one icon in the whole app. The names in `kit/icons.tsx` are for the kit
itself. An icon with no word beside it must be one everybody knows.

## Phones

Everything works at 375px. The bar keeps the icons and drops the words, then the least needed buttons. Panels become
sheets. What a finger presses is 28px at least with room around it, and what hover shows is reachable without it. A field
has 16px text on a touch screen (the kit does it), or an iPhone zooms in.

## Before you hand it over

- [ ] The content is what you see first. With every label covered, the page still reads
- [ ] One main button at most. Nothing is there that nobody asked for
- [ ] Only tokens, two weights, the corners above, and shadows only on what floats
- [ ] Hover and focus on everything that can be pressed, and a tooltip on every icon button
- [ ] Dark looks designed, not inverted
- [ ] Put a picture of it beside the Kit app (`pnpm app:stub kit`): they look like one family
