import {
  Add01Icon,
  ArrowDown02Icon,
  ArrowUp02Icon,
  Delete02Icon,
  DragDropVerticalIcon,
  ListViewIcon,
  MoreHorizontalIcon,
} from "@hugeicons/core-free-icons";
import { Confirm, Icon, IconButton, Item, Line, Menu, type Toast } from "alto-ui/kit";
import { useRef, useState } from "react";
import { same } from "../shared/edit";
import { MAX_STEPS, type Step } from "../shared/model";
import { actions, groups, type DragAction } from "./actions";
import { Choice, Field, Parameter, type Editor } from "./parameters";
import { Source } from "./source";

function Insert({ index, add, last, drop }: { index: number; add?: (step: Step, index: number) => void; last?: boolean; drop: boolean }) {
  const label = last ? "Add action" : "Add action before step " + (index + 1);
  return (
    <div className="join" data-drop={drop || undefined}>
      {add && (
        <Menu
          align="center"
          label={label}
          trigger={
            last ? (
              <button type="button" className="pill is-words">
                <Icon name={Add01Icon} />
                <span>Add action</span>
              </button>
            ) : (
              <IconButton label={label} icon={Add01Icon} />
            )
          }
        >
          {groups.map(({ title, kinds }, i) => (
            <div key={title} role="group" aria-label={title}>
              {i > 0 && <Line />}
              {kinds.map((kind) => (
                <Item key={kind} icon={actions[kind].icon} onSelect={() => add(actions[kind].initial, index)}>
                  {actions[kind].title}
                </Item>
              ))}
            </div>
          ))}
        </Menu>
      )}
    </div>
  );
}

/** Which step of `was` each one of `now` is, by what they say. Undefined for a new one, and where it could be either of two alike. */
function origins(was: Step[], now: Step[]): (number | undefined)[] {
  const more = now.length - was.length;
  const least = Math.min(was.length, now.length);
  let top = 0;
  while (top < least && same(was[top], now[top])) top++;
  let end = 0;
  while (end < least && same(was.at(-1 - end), now.at(-1 - end))) end++;
  // At most one changed where it stands, as by typing.
  if (!more && top + end >= least - 1) return now.map((step, i) => (step.kind === was[i]!.kind ? i : undefined));
  // Only added or only removed. Steps counted both from the top and from the end are alike: any of them may be the new or the removed one.
  if (top + end >= least) return now.map((_, i) => (i < least - end ? i : i >= now.length - least + top ? i - more : undefined));
  const only = (steps: Step[], step: Step) => {
    const at = steps.flatMap((other, i) => (same(other, step) ? i : []));
    return at.length === 1 ? at[0] : undefined;
  };
  return now.map((step) => (only(now, step) === undefined ? undefined : only(was, step)));
}

/**
 * A key for each step's row. Steps have no IDs, so the list before tells which is which: a field keeps the caret as others
 * add, move or remove steps. A row that can't be told from another is drawn anew, so nothing typed goes into another step.
 */
function useKeys(steps: Step[]) {
  const last = useRef({ steps: [] as Step[], keys: [] as number[] });
  const next = useRef(0);
  const { steps: was, keys } = last.current;
  if (was !== steps) last.current = { steps, keys: origins(was, steps).map((i) => (i === undefined ? next.current++ : keys[i]!)) };
  return last.current.keys;
}

export function Flow({
  shortcut,
  typing,
  editable,
  change,
  report,
  drag,
  drop,
  add,
  move,
}: Editor & {
  report: (toast: Toast) => void;
  drag: DragAction;
  drop?: number;
  add?: (step: Step, index: number) => void;
  move: (from: number, to: number) => void;
}) {
  const { steps, format } = shortcut;
  const keys = useKeys(steps);
  const [removing, setRemoving] = useState<{ title: string; remove: () => void }>();
  const without = (index: number, ...next: Step[]) => ({ steps: [...steps.slice(0, index), ...next, ...steps.slice(index + 1)] });
  const list = useRef<HTMLOListElement>(null);
  /** The menu was opened from its own button, as by keyboard: the focus goes with a step it moves. A mouse leaves it where it was. */
  const held = useRef(false);
  /** Where the step stands that the question is about: once it is removed the focus goes to the one there, or the last. */
  const asked = useRef(0);
  const optionsButton = (index: number) => list.current?.querySelectorAll<HTMLButtonElement>(".step > .row button")[index];
  const shift = (from: number, to: number) => {
    move(from, to);
    // One of two alike is drawn anew (useKeys), and the button that had the focus goes with the old one.
    if (held.current) requestAnimationFrame(() => optionsButton(to)?.focus({ preventScroll: true }));
  };
  return (
    <>
      <Source {...{ shortcut, editable, change, report, typing }} />
      <ol ref={list} className="steps" aria-label="Actions">
        {steps.map((step, i) => {
          const { title, icon } = actions[step.kind];
          // Steps have no IDs. Key only the menus by content so a change closes them without interrupting typing.
          const stepKey = JSON.stringify(step);
          return (
            <li key={keys[i]}>
              <Insert key={stepKey} index={i} add={add} drop={drop === i} />
              <div className="card step" tabIndex={-1}>
                <div className="row">
                  {editable && (
                    <span className="grip" aria-hidden draggable onDragStart={(e) => drag(e, i)}>
                      <Icon name={DragDropVerticalIcon} />
                    </span>
                  )}
                  <Icon name={icon} />
                  <h3>{title}</h3>
                  {editable && (
                    <Menu
                      key={stepKey}
                      align="end"
                      trigger={<IconButton icon={MoreHorizontalIcon} label={title + " options"} />}
                      onOpenChange={(open) => open && (held.current = document.activeElement === optionsButton(i))}
                    >
                      <Item icon={ArrowUp02Icon} disabled={!i} onSelect={() => shift(i, i - 1)}>
                        Move up
                      </Item>
                      <Item icon={ArrowDown02Icon} disabled={i === steps.length - 1} onSelect={() => shift(i, i + 1)}>
                        Move down
                      </Item>
                      <Line />
                      <Item danger icon={Delete02Icon} onSelect={() => ((asked.current = i), setRemoving({ title, remove: () => change(without(i)) }))}>
                        Remove action
                      </Item>
                    </Menu>
                  )}
                </div>
                <div className="parameter">
                  <Parameter
                    step={step}
                    stepKey={stepKey}
                    editable={editable}
                    change={(value) => change(without(i, value))}
                    type={(value) => typing.type(without(i, value))}
                    save={typing.save}
                  />
                </div>
              </div>
            </li>
          );
        })}
      </ol>
      <Insert last index={steps.length} add={add} drop={drop === steps.length} />
      {editable && steps.length === MAX_STEPS && <p className="hint">All {MAX_STEPS} steps are in use. Remove an action to add another.</p>}
      <section className="card block" aria-label="Output">
        <div className="row">
          <Icon name={ListViewIcon} />
          <h2>Output</h2>
        </div>
        <div className="panel-named">
          <span>List format</span>
          <Choice
            label="List format"
            editable={editable}
            options={{ checklist: "Checklist", bullets: "Bullet list", numbered: "Numbered list", plain: "Plain text" }}
            value={format}
            change={(format) => change({ format })}
          />
        </div>
        <label className="panel-named">
          <span>List title</span>
          <Field label="List title" value={shortcut.title} editable={editable} max={80} save={typing.save} type={(title) => typing.type({ title })} />
        </label>
        <p className="hint">Type {"{date}"} to add the day of the run.</p>
      </section>
      <Confirm
        open={!!removing}
        onOpenChange={(open) => !open && setRemoving(undefined)}
        refocus={() => optionsButton(asked.current) ?? optionsButton(asked.current - 1) ?? null}
        title={"Remove “" + removing?.title + "”?"}
        action="Remove"
        onAction={() => removing?.remove()}
      >
        This takes the step out of the shortcut for everyone.
      </Confirm>
    </>
  );
}
