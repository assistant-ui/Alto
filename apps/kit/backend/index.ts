// Kit's LiveWorker (alto.actors.Kit): a file is one piece of the kit. It keeps which, and nothing else: the piece itself
// and its code are the app's, so a file always shows it as the kit has it now.
//
// The page's calls (RPC): piece() and show(file). Alto asks title() for the file's name where it lists files to pick.
import { DurableObject } from "cloudflare:workers";
import { PIECES } from "../shared/pieces";

type AltoHost = { caller(): { roles: string[] } | undefined };

export class Kit extends DurableObject {
  #sql = (() => {
    const sql = this.ctx.storage.sql;
    sql.exec(`CREATE TABLE IF NOT EXISTS shown (piece TEXT NOT NULL)`);
    return sql;
  })();

  /** The piece this file is, by its example's file. Null for a new one, until somebody picks. */
  piece(): string | null {
    const [row] = this.#sql.exec(`SELECT piece FROM shown`).toArray();
    return row ? String(row.piece) : null;
  }

  /** Makes a new file this piece, and answers what it is: the first pick stays, so a second one changes nothing. */
  show(file: unknown): string {
    const roles = (this.env as { alto?: AltoHost }).alto?.caller()?.roles ?? [];
    if (!roles.includes("owner") && !roles.includes("editor")) throw new Error("Only the file's owner and editors pick what it shows.");
    const [name] = PIECES.find(([of]) => of === file) ?? [];
    if (!name) throw new Error("The kit has no such piece.");
    const is = this.piece();
    if (!is) this.#sql.exec(`INSERT INTO shown (piece) VALUES (?)`, name);
    return is ?? name;
  }

  title(): string | undefined {
    return PIECES.find(([file]) => file === this.piece())?.[1];
  }
}
