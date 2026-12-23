# Kit

`apps/kit` shows the design system every new Alto app is drawn in. Opened by itself it is the whole kit. Open on a piece
(Buttons, Menu, Orb) makes that piece a file of the person's own the first time, and opens the same one after that: to
find in Browse, put on Home and share. A file keeps only which piece it is (`backend/index.ts`), so it always shows the
piece as the kit has it now. One given another name is left alone, and the piece gets a new file.

It keeps no copy of anything:

- **Components**, **Motion** and **Charts**: each piece is a file in `src/examples/`, run on the page and shown as its own
  code. A new piece of the kit (`packages/ui/src/kit`) gets a file there and a line in `src/pieces.ts`. Files name their
  piece by that file's name, so renaming one there leaves people's files of it with nothing to show.
- **Foundations**: the tokens are read from `kit.css`.
- **Rules** and **Build**: `.claude/skills/alto-app/design.md` and `SKILL.md`, as agents read them.
- **Icons**: every free Hugeicons icon, loaded when the page is opened.

See it with `pnpm app:stub kit`, whose files are gone when it stops. Mint holds its key; it has no release yet (`pnpm app publish kit --first` is its first).
