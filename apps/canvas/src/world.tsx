// The board's items, each drawn by ItemView, a line from where what it is joined to is.
import { MovedCaret } from "alto-ui/moved-caret";
import { memo } from "react";
import type { Item } from "../shared/board";
import type { Drawing } from "./draw";
import { endsOf, type ById } from "../shared/geometry";
import { ItemView, type OnLong, type OnText, type Pictures } from "./items";

export type WorldProps = {
  items: readonly Item[];
  byId: ById;
  /** How much there is of each item an agent is drawing. */
  parts: Drawing["parts"];
  editing?: string;
  faint?: ReadonlySet<string>;
  ready: boolean;
  pictures: Pictures;
  onText: OnText;
  onLong: OnLong;
  onFit: (item: Item, need: () => number) => void;
};

/** The items of the board, each where it is. Its own component, so that panning and zooming, which change none of them, draw none again. */
export const World = memo(function World({ items, byId, parts, editing, faint, ready, pictures, onText, onLong, onFit }: WorldProps) {
  const drawn = items.map((item) => {
    const ends = item.kind === "line" ? endsOf(item, byId) : undefined;
    return <ItemView key={item.id} item={item} ax={ends?.a.x} ay={ends?.a.y} bx={ends?.b.x} by={ends?.b.y} flat={ends?.flat} upTo={parts.get(item.id)?.stroke} editing={item.id === editing} faint={!!faint?.has(item.id)} ready={ready} pictures={pictures} onText={onText} onLong={onLong} onFit={onFit} />;
  });
  return (
    <>
      <MovedCaret />
      {drawn}
    </>
  );
});
