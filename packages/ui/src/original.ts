/** A part, in bytes: as much as one request carries. Every part but the last is whole. */
export const PART = 1024 * 1024;
/** The largest original: a file has 1 GB of room, and a replacement is all here before what it replaces goes. */
export const MAX_BYTES = 500 * PART;

/** The original as somebody saw it who renames it. */
export type Saw = Pick<Original, "id" | "name">;
/** Whether `there` may be called `name` by somebody who saw it as `saw`: another file put here since, or one renamed since, keeps its name. */
export const mayRename = (there: Original, name: string, saw?: Saw): boolean => !saw || there.name === name || (there.id === saw.id && there.name === saw.name);

const MAX_NAME = 200;
/** Whether `text`, without spaces around it, can be an original's name; BAD_NAME says why not. */
export const isName = (text: string): boolean => !!text && text.length <= MAX_NAME && !/[/\\\p{Cc}]/u.test(text);
export const BAD_NAME = `A name is 1 to ${MAX_NAME} characters, without slashes.`;

/** The original as the page knows it. `id` is new with each one, so its bytes never change under an id. */
export type Original = { id: string; name: string; type: string; size: number; at: number };
export const partsOf = (size: number) => Math.ceil(size / PART);
