import { characterEntities } from "character-entities";
import { fromTable } from "alto-ui/from-table";

/** marked leaves character references as written: by the table, since a LiveWorker has no document. */
export const named = (text: string) =>
  text.replace(/&(?:#(\d{1,7})|#x([\da-f]{1,6})|(\w+));/gi, (as, ten?: string, hex?: string, name?: string) => {
    if (name) return fromTable(characterEntities, name) ?? as;
    const code = ten ? Number(ten) : parseInt(hex!, 16);
    // As Markdown has it: no character has this number.
    return !code || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff) ? "\ufffd" : String.fromCodePoint(code);
  });
