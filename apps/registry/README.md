# Registry

`apps/registry` is the kit as a [shadcn registry](https://ui.shadcn.com/docs/registry): each of its pieces live, with the
command that copies it into a React project.

```sh
npx shadcn@latest add https://alto-os.com/r/accordion.json
```

It keeps no copy of anything. The pieces, their notes and how they are shown are Kit's (`apps/kit`). After them come the
widgets, Registry's own, made of the kit's pieces (`src/widgets`, listed in its `list.ts`). `registry.ts` makes the items
from the source of both (`packages/ui/src/kit` for the kit's), and `serve.ts` writes them to `/r` as the dashboard is built. A
piece brings only the modules it needs, whatever the kit's index has, and its styles need no Tailwind.

A file is a team's registry: the components its people added, over the kit's. `backend/` keeps them and gives agents the
same commands. A file is private and shadcn's command can't sign in, so Copy command makes an address of that one component
that works for an hour (`env.alto.signUrl`), once the file's owner has allowed it. A component somebody added runs in Pages'
sandboxed frame, after a press. One that is a single SVG is an icon: it shows as a picture at once, in smaller boxes.

Where Alto's assistant works in the file, the eyes in the corner open it. Otherwise they open the assistant the person picked, or the way to sign in.
It can read the team's components and Alto's. For editors it can add or change the team's components.
While the editor is open it writes in the unsaved draft (`src/offer.ts`). The kit's code comes from
`/kit-code.json` (`kit-code.ts`), its styles from the page. Viewers and editors can download earlier chats
with Registry and unsent words while this browser still has them, from a menu that the name has only then.

See it with `pnpm app:stub registry`. Release: `pnpm app publish registry` (Mint signs it).
