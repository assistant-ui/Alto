// Lightbox's pins sidebar: groups every pin by scene and focuses its frame when clicked.
import { cn } from "alto-ui";
import { DEVICES, pinsByScene, type PinState, type Registry } from "./model";

export function Pins({
  registry,
  pins,
  pinsFailed,
  onSelect,
}: {
  registry: Registry | undefined;
  pins: PinState[];
  pinsFailed: boolean | undefined;
  onSelect: (pin: PinState) => void;
}) {
  const groups = registry ? pinsByScene(registry.scenes, pins) : [];
  return (
    <aside aria-label="Pins" className="w-80 shrink-0 overflow-auto border-l bg-background px-gutter py-3 max-sm:fixed max-sm:inset-x-0 max-sm:bottom-0 max-sm:z-20 max-sm:max-h-[55%] max-sm:w-auto max-sm:border-t max-sm:border-l-0">
      <h2 className="text-title">Pins</h2>
      {!groups.length && (
        <p className="mt-2 text-muted-foreground">
          {pinsFailed ? "Couldn't read the pins. Open Pins again to retry." : registry?.pins && pinsFailed === undefined ? "Reading the pins…" : registry?.feedback ? "No pins yet. Choose Comment, then click a frame." : "This source takes no pins."}
        </p>
      )}
      {groups.map((g) => (
        <section key={g.scene.id} aria-label={g.scene.title} className="mt-4">
          <h3 className="mb-1.5 flex justify-between gap-2 font-medium">
            <span className="truncate">{g.scene.title}</span>
            <span className="shrink-0 font-normal text-muted-foreground">{g.scene.surface}</span>
          </h3>
          <ul className="grid gap-1.5">
            {g.pins.map((p) => (
              <li key={p.id} data-pin-item={p.id} className="relative">
                <button
                  type="button"
                  className="grid w-full cursor-pointer gap-1.5 rounded-control border px-2.5 py-2 text-left outline-none hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring/50"
                  onClick={() => onSelect(p)}
                >
                  <span className="line-clamp-3">{p.comment}</span>
                  <span className={cn("flex flex-wrap items-center gap-2 text-caption text-muted-foreground", p.url && "pr-12")}>
                    <span className={cn("rounded-full px-1.5 py-px font-medium", p.state === "done" ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400" : "bg-rose-500/15 text-rose-600 dark:text-rose-400")}>{p.label}</span>
                    <span>{`${DEVICES[p.device].label} · ${p.scheme}`}</span>
                  </span>
                </button>
                {p.url && (
                  <a href={p.url} target="_blank" rel="noopener noreferrer" className="absolute right-2.5 bottom-2 text-caption inline-link">
                    Thread
                  </a>
                )}
              </li>
            ))}
          </ul>
        </section>
      ))}
    </aside>
  );
}
