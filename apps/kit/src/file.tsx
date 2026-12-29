// A file of the app: one piece of the kit, by itself.
import { alto } from "@alto-os/sdk";
import { ThemeToggle } from "alto-ui/kit/theme";
import { useEffect } from "react";
import { Shown } from "./components";
import { Mark } from "./mark";
import { PIECES } from "../shared/pieces";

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
              <Shown file={file} name={name!} stage={stage} />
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
            <Mark />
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
