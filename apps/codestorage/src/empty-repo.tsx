import { Button, cn } from "alto-ui";
import { useEffect, useState } from "react";
import { DEFAULT_BRANCH } from "../shared/git";
import { showMarks } from "alto-ui/hidden-marks";
import { cloneUrl } from "./clone-view";
import { head } from "./committed";
import { startWithReadme } from "./folder-view";
import { imports } from "./import-export";
import { repo } from "./repository";
import { branch, canWrite, meta } from "./state";
import { Box, NOTE, PAGE_TITLE } from "./ui";

/** A branch as a word of a shell's line: git allows `;`, `$` and a quote in its name, and one that begins with a dash would be an option. */
const shellWord = (name: string) => {
  const ref = name.startsWith("-") ? `refs/heads/${name}` : name;
  return /^[\w./-]+$/.test(ref) ? ref : `'${ref.replaceAll("'", "'\\''")}'`;
};

export function Start() {
  const [empty, setEmpty] = useState(false);
  useEffect(() => void repo.branches().then((b) => setEmpty(b.length === 0)), []);
  const url = cloneUrl();
  return (
    <section className="mx-auto grid w-full max-w-2xl content-start gap-4 px-gutter pt-12 pb-10">
      <h2 className={PAGE_TITLE}>{showMarks(`${meta.name} is empty`)}</h2>
      <p className="text-muted-foreground">{head === undefined && branch !== DEFAULT_BRANCH ? showMarks(`${branch} has no commits yet.`) : "Start it with files. They're ready to commit once you add them."}</p>
      {canWrite && (
        <div className="flex flex-wrap gap-2">
          <Button onClick={() => void startWithReadme(undefined)}>Start with a README</Button>
          <Button variant="outline" onClick={() => void imports.zip(undefined)}>
            Import a .zip
          </Button>
          <Button variant="outline" onClick={() => void imports.folder(undefined)}>
            Import a folder
          </Button>
          {empty && (
            <Button variant="outline" onClick={() => void imports.bundle()}>
              Import a git bundle
            </Button>
          )}
        </div>
      )}
      <p className={NOTE}>
        A bundle keeps every branch and commit. Make one from a clone with <code className="inline-code">git bundle create repo.bundle --all</code>.
      </p>
      {url && (
        <Box head={<strong className="font-medium">Or push a repository you have</strong>}>
          <pre className="overflow-x-auto px-4 pt-3 font-mono text-meta">{showMarks(`git remote add origin ${url}\ngit push -u origin ${shellWord(branch)}`)}</pre>
          <p className={cn(NOTE, "px-4 pt-2 pb-3")}>Git asks for a password: use a git access token from Clone.</p>
        </Box>
      )}
    </section>
  );
}
