# The design system

The look of Alto apps, as a kit: `packages/ui/src/kit`. The Kit app shows every piece live, and `apps/kit/src/examples/` is
their code to start from. **The content is the page. The controls float over it** as white
pills and panels on a near-white ground, in black ink, with navy for what is selected. Nothing is decorated, nothing
shouts, and nothing on screen is there without a job.

```tsx
import "alto-ui/kit.css";                                      // once, first, or @import it at the top of the app's styles.css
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
- **Bar.** `<Bar left={…} right={…} />` draws `.bar` with its two `.bar-side`s: 7px from the top, 8px from the sides, pills 6px apart. It starts after the mark a shell may draw there (an app open by itself), as `Panels` does. One with words is `.pill.is-words`, the
  words in a `span`. Left: the app
  (`AppPill`), what this is (`NamePill`, the trigger of its `Menu`), undo, and what you add. Right: view, the main action, and
  `SharePill`, with who is here. No full-width header and no line under it.
- **Panels.** Options for what is selected open beside it: `Panel`, 296px, at the right, and a sheet on a phone. It floats, so
  the page makes the room: a column moves over by 304px when it would be covered. In it, `.panel-part` is a group, named by a
  `.panel-name`, and `.panel-named` a field with its label. Words a person may want to copy get `user-select: text`.
- **Few controls.** Show what is used all the time. The rest goes in a menu, or appears with what it acts on once that is
  selected.
- **The app hears of every change.** When an app keeps what a widget shows, each control in the widget that changes it
  hands the change to the app: writing, and also clearing, a new one, reordering, marking done and undoing. What it hands
  the app it also takes back and draws, so what was kept shows again after a reload.

## Which piece

| To | Use |
|---|---|
| do something, with an icon everybody knows | `IconButton`, in a `.pill` with the ones it belongs with |
| do something that needs its word | `.tb` in a pill; `button.pill` on its own |
| do the one main thing in a dialog or an empty page | `.solid-btn`, one at most in sight; beside it `.outline-btn` or `.muted-btn`. On an empty page they stand in `.alone-do` |
| delete or remove, in a dialog | `.solid-btn.is-danger`: dark red words on light red |
| delete or remove, with an icon | `IconButton` with the class `is-danger`: a red icon, on light red under the pointer |
| delete or remove, in a menu | `Item` with `danger`: red words, on light red under the pointer |
| send or add what was typed | `.send`, round, at the end of its field |
| choose from a list, or find the less used things | `Menu` with `Item`, `Sub`, `Line` |
| show anything else from a button | `Pop` |
| choose one of two to four, or go between two views of one thing, as Preview and Code | `Segments`, in words, or with an `icon` each where everybody knows them; choices drawn another way are a `radiogroup` too, whose arrow keys are `alto-ui/keys`' `radioKeys` |
| choose one of more | `ChoiceField` |
| turn one thing on or off | `Switch`, in a `.panel-switch` label; `Toggle` for a button that stays pressed, as Pin or Bold, several in a `ToggleGroup` |
| choose what kind of thing to make | `CreateTiles`, a color and a `sketch` each |
| let people drag a number or a range | `Scrubber`; several that belong together, `ScrubberStack` |
| show how far along a video or a sound is | `MediaTrack` from `alto-ui/kit/media-track`, with its `usePlayer`, and `useWave` for a sound |
| go back and forward through what was open | `WayBar` |
| pick a look, a style or a cover by its name | `PreviewList`, which shows the picture of the one pointed at |
| show what people made, in a grid | `PageCard`, by its first page |
| ask for something that takes a few lines | `PromptBox`; an app named in it, or in any sentence, is an `AppName` with its logo. Where what is typed can name things, as with an "@" (`alto-ui/kit/sign-menu`), the field is a `TagField`: its text stays plain |
| compare how much several things have | `StripeList`; one alone, `StripeMeter` |
| show who does what when, for a day | `Schedule` |
| show a short talk | `Bubbles` |
| show what changed in a file, and its pull request | `DiffView`, `PullRequestCard` |
| show an email before it goes | `MailDraft` |
| show a figure and how it moved | `Stat` |
| show what was made with what was asked for on top | `Layers`; a site in it, `SiteFrame`, and a brand's email, `Poster` |
| show slides | `DeckCard`; three to five small cards of anything in a pile, `CardFan` |
| give an empty place, or somebody without a picture, a face | `Critter` |
| list what something is made with, or who it works with | `LogoList`, with the marks in `alto-ui/kit/logos`; for Alto's apps, `bare` with those in `alto-ui/kit/app-marks` |
| scroll in a place of its own | `ScrollArea`; `ScrollFade` where no bar should show |
| part two things that don't belong together | `Separator`, with a word such as "or" in it for a choice; space alone where that is enough |
| name a control that isn't an `IconButton` | `Tip` around it, with its `shortcut` |
| choose any of several things in a list or a table | `Checkbox`; over them all, one with `mixed` while only some are chosen |
| type a line | `TextField`, with `clear` where it is emptied often, as a search is, and `error` for what can't be taken |
| name a control on a page or in a dialog, with a hint or what is wrong under it | `Field` around it, which then needs no `label`; several that belong together in a `FieldSet` |
| let a press on some words work a switch or a checkbox | `Label` around both |
| add files | `FileInput`, or with `button` where there is no room to drop. Give it `progress` while they go up, and `onRetry` |
| choose the part of a picture to keep | `ImageCropper`, with `frame` and `round` for a person's photo; `cropImage` cuts it |
| show where a link goes before it is pressed | `HoverCard`; all that is in it is on that page too |
| type, with suggestions, where anything may be typed | `Autocomplete` |
| find one of a long list by typing, or several with `multiple` | `Combobox` |
| type a date people know by heart, as a birthday, with `time` for the hour | `DateInput` |
| pick a day, or the first and last of a few with `range` | `DatePicker` in a field; `Calendar` where the month stays on the page |
| pick a color | `ColorPicker`, with `alpha` where it can be see-through |
| find what the app can do, or where to go, by typing (⌘K) | `Command` |
| look through things side by side, a few at a time | `Carousel`; big cards with `large` |
| type more, or anything else | `.field` around an `input` or a `textarea`, with `useDraft` when the words are the file's; `NumberField` for a number; `.field` around an `input type="time"` for a time |
| take words that may be too many, as a message | no `maxLength`, which cuts a long paste without a word: give `TextField` a `most`, or wrap a custom control in `LimitedField` with `most` and `length` as its host counts. The field says how much to take out. Keep Send or Save waiting until it fits. For a short name `maxLength` will do |
| rename a thing where its name stands | `NameField` (`alto-ui/name-field`) in its place: Enter or leaving it renames, Escape doesn't, and the name it opened with is never put over one somebody gave meanwhile |
| empty a field once what was typed in it was taken, as a message or an invitation | `useSentWords` (`alto-ui/sent-words`), which `AskBar` has in it: people type on meanwhile, so only the words that were sent go |
| list things on the page | rows in a `.card` |
| list apps, services or accounts to add and manage | `ListRow`, with the brand's mark as its `icon`; with `onClick` where a press opens its settings |
| show files in a grid | `FileCard` |
| show a place | `PlaceCard`, with a photo of the place itself |
| let people comment, answer and react | `CommentThread`, and `CommentField` for a new one |
| label a thing with words of a person's own | `Tags` |
| pick an emoji for a page or a list | `EmojiPicker` in a `Pop` |
| show things of one kind with several facts each | `DataTable`, with real logos where they are brands, and `iconSize` 20 for apps' marks |
| let people write a small table | `EditTable` |
| go around a long page | `Outline` |
| mark a rated place on a map | `RatingPin` |
| offer two to four things to do or places to start | `PictureCard`, with `PictureTiles`, `PictureRows` or `PictureStack` as its `picture`, each on another `bg` |
| ask before something is gone | `Confirm` |
| say what just happened, went wrong or is going on | `Toasts`: `good`, `problem` or `busy`, what happened in a few words, and what to do in `detail`. A `problem` is dark red on light red |
| speak, or stop what is coming | `.send` with `AudioWave01Icon`; `.send.is-stop` with `StopIcon`, where Send was |
| say something new is behind a button | `IconButton` with `fresh` |
| show numbers | a chart from `diagrammatic`, in `Chart` from `alto-ui/kit/chart`: `Column`, `Line`, `Bar`, `Pie` with `inner`; `Sparkline` and `ProgressRing` on their own. Never drawn by hand, its colors are set, one measure to a chart |
| show how much happened on each day, over weeks | `ActivityGraph` from `alto-ui/kit/activity-graph`, with a count for each day |
| lay out an app with a sidebar, details or a drawer | `Panels` from `alto-ui/kit/panels`: `left`, `right`, `bottom`, and `headers`. It has the toggles, ⌘B ⌘I ⌘J, and sheets on a phone |
| go from place to place | `Sidebar` in `left` of `Panels`: pages with an icon in `nav`, then a `SidebarSection` for each kind of thing, its rows without icons, `SidebarGroup` for days, `SidebarFold` for a row with rows of its own under it, and `SidebarAccount` in `foot`. The open one is gray, not blue |
| show who is signed in, settings, help and signing out | `Menu` on the sidebar's `SidebarAccount`, `width="trigger"`: `MenuWho` first, `MenuNews` in a Help `Sub` |
| show what is left of a plan | `UsageRing`, beside the `SidebarAccount`; `UsageMeter` where there is room for a bar |
| say one word about a thing: its state, a count, that it is new | `Badge` |
| change what is selected | `Panel` with a picture of it as its `cover`, `about` it, and the one thing to do in its `foot`; in it `SettingsSection`s with a `SettingsRow` for each thing, four or five at most |
| let people change settings | `Settings` with `SettingsSection`s of `SettingsRow`s: lines between them, never a ground behind them |
| go between an app's few places on a phone | `TabBar`, on glass at the foot; `plain` where nothing scrolls under it |
| put controls over a picture, a map or what scrolls | glass: `GlassBar` at the top, `GlassGroup` for buttons of one kind, `GlassButton`, `GlassMenu`, `GlassActions`, and `GlassSheet` for more about it. Only what floats over content is glass, never the content (but for a `QuoteCard`) and never glass on glass; one tinted button at most. On a plain page use the usual ones |
| show a quote | `QuoteCard`, a few words, with an `Orb` behind its glass that barely turns |
| write to an assistant, with files, tools or a choice of model | `Composer`, with `TrayButton`s in its `tray`, and a `TagField` as its `field` where what is typed can name things; `AskBar` where there is only the question |
| ask an assistant | `AskBar`, at the foot of the page |
| offer what an assistant could do next | `Suggestions` |
| keep a spoken conversation at hand over the page | `VoiceBar`, around an `Orb` |
| show an assistant as somebody | `AgentDots`, `looking` while it writes, `speaking` while it speaks; `pill` where it floats over the page, as Alto's eyes in an app do, and `glass` for one of glass |
| find words in a conversation | `ConversationSearch` |
| show a picture an assistant is making | `ImageGeneration` |
| go between what is open in a side panel | `TabStrip` in one of `Panels`' `headers`, its `add` the plus: an `IconButton`, or a `Menu` with one |
| list questions, or sections, that open under their names | `Accordion` |
| open one section under its name | `Collapsible` |
| open something else under the row that was pressed | `Fold`, so it slides open. Never there at once. What shows only while something is folded goes in a `Fold` of its own |
| fill in a few things over the page | `Dialog`, its buttons in `foot`. For what can't be undone, `Confirm`. When the page shows the command's result before the answer (`optimistic`), the dialog closes as it is pressed. Refused, it opens again with what was typed and why (`Field`'s `error`), or, if the person has gone on to something else, a toast says so and its action opens it |
| look through a list, or fill in more than a dialog holds, over the page | `Drawer`, from the side, and from the foot on a phone |
| show code | `Code` from `alto-ui/kit/code`, always with its `language`; `CopyButton` from `alto-ui/kit/copy-button` beside anything else to copy. Never code in one color |
| show the files of a project | `FileTree` from `alto-ui/kit/file-tree`; one file alone, `KindIcon` from `alto-ui/kit/file-kind` |
| show what an agent did on the way to its answer | `Trace` with a `TraceStep` for each thing: thinking, a tool, its sources. The title is a sentence that says how it went |
| show what a conversation made, read and used | `ThreadSummary`, in a `.card` or a `Pop` |
| show where the others in a file are | `PersonCaret` in the text, with `PersonSelection` before it; `PersonBox` around a block they picked; `PersonPointer` over a board. A color each from `PEOPLE_COLORS` |
| show a site, with its tabs and address | `WebPreview`, with `picture` for All tabs; a tab beside it for an app's code, `CodeOf` from `alto-ui/kit/sandbox` |
| let people try an app, and read its code | `Sandbox` from `alto-ui/kit/sandbox`, with the app's `icon` and its `files`. Code that isn't trusted runs in an iframe with a `sandbox` of its own |
| show how long each step of a run took | `TraceWaterfall` with a span for each step |
| say something that stays true, in the page | `Notice`, its `tone` `info`, `good`, `warning` or `problem`. One at a time where you can. For text a file refused, `Unsaved` (`alto-ui/unsaved`) |
| take a row, a file or a question away at one press | Nothing, where the button goes with it: the second press of a double-click isn't heard on what moved there. `firstPress` (`alto-ui/first-press`) round what the button does, where the button stays and is the next one's. `data-many` on a button made to be pressed fast, as a tab's Close |
| say how long ago something was | `ago` or `agoShort` (`alto-ui/ago`), and `useMinute` (`alto-ui/use-minute`) in the component that says it, or "just now" stays on a page left open |
| say that what somebody just did failed, in one line beside it | `ErrorLine` (`alto-ui/kit/error-line`), which screen readers say. Never a red `p` of your own |
| show a list whose newest is at its foot (a chat, a log, words that stream in) | `useFoot` (`alto-ui/use-foot`): it goes along with what comes until the person goes up, and again once they are back down |
| draw what other people wrote (a file, a README, a row of theirs) | `Boundary` (`alto-ui/boundary`) round each, with what converts it inside, too: one that can't be drawn says so in its place, and the page stays. Without one, React takes the whole page away. It catches only what is thrown while drawing: things read together each need a catch of their own. Code and names from others go through `showMarks` (`alto-ui/hidden-marks`) |
| take a title, a name, a tag or a search: what is one line | `oneLine` (`alto-ui/one-line`) over what is typed, pasted or read from a file, and `isOneLine` where a value is checked; a paste brings U+2028 and U+2029, which end a line too |
| give an assistant a face | `Orb` from `alto-ui/kit/orb`, with its name as the `seed` and half its size as the `radius`. One large one to a page |
| let people pick a wallpaper (a cover, a card's picture) | `BgChoice` from `alto-ui/kit/bg-choice`, in a `Pop`; `bgGradient(bgColors(name, dark))` from `alto-ui/kit/bg-colors` draws the one picked, small |
| put color behind a page, as a wallpaper | `Bg` from `alto-ui/kit/bg`, with its `name` (one of `BACKGROUNDS`, or any name) and `dark` for its dark look. It fills what it is put in. `motion` off holds it still. One to a page; `swatch` for a small picture of it |
| scroll a part of the page | `ScrollFade`, which fades an edge while there is more. Anything else that scrolls has the kit's scroll bar by itself: a thin round thumb on no track, there while the pointer is over it. Never set `scrollbar-width: thin` or `scrollbar-color`, which turn it off; `scrollbar-width: none` hides it. With `sr-only` text in it, it is positioned (`relative`): else what is around it scrolls as far down as that text, into blank space |
| let a person choose light or dark | `ThemeToggle` from `alto-ui/kit/theme`. Only where an app needs its own: without it an app follows the system |
| change an icon as it is pressed | `IconButton` with `swap` |
| show a person, people | `Avatar`, `AvatarGroup` |

Every icon button has a `label`, which is its tooltip. Give it its `shortcut` too. Never a native `<select>`, `alert` or
`title` attribute. Something that isn't built yet is left out; only if it was asked for by name is it an `Item` with `soon`.

If a piece is missing, build it in the app from the tokens. Once a second app needs it, move it to
the kit, with an example in `apps/kit`. The app it came from uses it from there in the same change, and
keeps only what is its own. Its CSS is a file beside it that it imports after its other imports, so only apps
that use it load it, and `all.css` lists it. Without its component a piece's classes have no look.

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
- Buttons and pills: 999px. Fields 16 (one line is a pill), toasts 14 with no border, panels, cards and popovers 16, menus 18, dialogs 20.
- **Corners share a center.** What lies inside a rounded thing has its corner less the gap: a menu's 18 less 6 is a row's
  12.
- Gaps are 2 in a pill, 4 to 8 between things that belong together, 12 to 16 inside a card, 32 between groups. Group with
  space first, then with a hairline. No boxes in boxes.

## States and motion

- A field has a draft only once someone types. Until then it shows the live value even while focused.
- Hover and keyboard focus look the same: the ground turns `--hover`. Style both, `:is(:hover, :focus-visible)`. **No focus
  ring**, and a field's border doesn't change when it is clicked.
- Selected on the page: a navy outline or the `--pick` ground. A control that is on: `--tint`.
- Disabled controls use `--ink-4`. An `.outline-btn` with `disabled` has no hover. Use `aria-disabled` when the keyboard
  still needs to reach a tooltip.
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
A brand (Slack, Gmail, GitHub) is its own mark, in its own colors, from `alto-ui/kit/logos`: `icon={SlackLogo}`, wherever an
icon goes. Never Hugeicons' outline of one, and never a mark for something that isn't that brand.

```tsx
import { Delete02Icon } from "@hugeicons/core-free-icons";
<IconButton icon={Delete02Icon} label="Remove" />   // the same for Item, Segments...; alone: <Icon name={Delete02Icon} />
```

The kit sets their size (16). Their line stays as it comes: never set a `strokeWidth`, or `stroke-width` in CSS, on one, to
make it bolder or for any other reason. One idea has one icon in the whole app. The names in `kit/icons.tsx` are for the kit
itself. An icon with no word beside it must be one everybody knows.

## Phones

Everything works at 375px. The bar keeps the icons and drops the words, then the least needed buttons. Panels become
sheets. What a finger presses is 28px at least with room around it, and what hover shows is reachable without it. On a
touch screen the kit has a menu's rows 44px high and a field's text 16px, or an iPhone zooms in.

## Before you hand it over

- [ ] The content is what you see first. With every label covered, the page still reads
- [ ] One main button at most. Nothing is there that nobody asked for
- [ ] Only tokens, two weights, the corners above, and shadows only on what floats
- [ ] Hover and focus on everything that can be pressed, and a tooltip on every icon button
- [ ] Dark looks designed, not inverted
- [ ] Put a picture of it beside the Kit app (`pnpm app:stub kit`): they look like one family
