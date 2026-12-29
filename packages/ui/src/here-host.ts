// Who has a file open, for its Statewire host: each page says so as it attaches (alto-ui/here), as context and not as a
// command, so nothing of it is kept and it goes when the page does. An app with more to say of each page (a color, where
// its person is) keeps that with it: `More`.

/** A page the file is open in: its own name for itself, its person (as LiveWorker.profiles() names them), and whether they can change the file. */
export type OpenIn = { id: string; user: string; write: boolean };
type Attach = { caller: { auth?: string | null } };

export class Here<More extends object = object> {
  readonly #tell: (here: (OpenIn & More)[]) => void;
  readonly #pages = new Map<object, OpenIn & More>();
  #soon: ReturnType<typeof setTimeout> | undefined;

  /** `tell` puts the list in the host's state: a moment later, once for all that came or went together. */
  constructor(tell: (here: (OpenIn & More)[]) => void) {
    this.#tell = tell;
  }
  #changed() {
    this.#soon ??= setTimeout(() => {
      this.#soon = undefined;
      this.#tell([...this.#pages.values()]);
    }, 0);
  }
  /** For the host's `contextChanged`. `more`: what else there is to say of the page, from what it `was` and all that are here. */
  came(said: Readonly<Record<string, unknown>>, attach: Attach, write: boolean, more?: (was: More | undefined, all: More[]) => More) {
    const all = [...this.#pages.values()];
    const was = this.#pages.get(attach);
    const taken = all.some((page) => page.id === said.tab);
    const id = was?.id ?? (typeof said.tab === "string" && /^[\w-]{1,64}$/.test(said.tab) && !taken ? said.tab : crypto.randomUUID());
    this.#pages.set(attach, { ...(more?.(was, all) as More), id, user: attach.caller.auth ?? "", write });
    this.#changed();
  }
  /** For its `detached`. */
  left(attach: Attach) {
    if (this.#pages.delete(attach)) this.#changed();
  }
}
