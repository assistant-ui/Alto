// A file of the app: one piece of the kit, by itself.
import { Layers01Icon } from "@hugeicons/core-free-icons";
import { alto } from "@alto-os/sdk";
import { Icon } from "alto-ui/kit";
import { ThemeToggle } from "alto-ui/kit/theme";
import { useEffect } from "react";
import { Shown } from "./components";
import { PIECES } from "./pieces";

export function PieceFile({ piece }: { piece: string }) {
  const [file, name, about, stage] = PIECES.find(([of]) => of === piece) ?? [];
  // Alto keeps a name the person gave the file over this one, and adds a number where another file has it.
  useEffect(() => {
    if (name) void alto.setTitle(name).catch(() => {});
  }, [name]);
  return (
    <>
      {file ? (
        <main className="page">
          <div className="column">
            <section aria-labelledby="name">
              <p className="about">{about}</p>
              <Shown alone file={file} stage={stage} />
            </section>
          </div>
        </main>
      ) : (
        <main className="alone">
          <p>This piece isn't in the kit any more.</p>
        </main>
      )}
      <header className="bar">
        <div className="bar-side">
          <h1 id="name" className="pill is-words">
            <Icon name={Layers01Icon} />
            <span>{name ?? "Kit"}</span>
          </h1>
        </div>
        <div className="bar-side">
          <div className="pill">
            <ThemeToggle />
          </div>
        </div>
      </header>
    </>
  );
}
