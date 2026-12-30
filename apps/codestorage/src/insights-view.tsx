import { cn, PANEL } from "alto-ui";
import { type ReactNode } from "react";
import { CommitsChart, ContributorsList, LanguageBar } from "./insights";
import { ago } from "alto-ui/ago";
import { Boundary } from "alto-ui/boundary";
import { showMarks } from "alto-ui/hidden-marks";
import { dayOf, fullDate, isTime } from "./ui";
import { BranchPicker } from "./branch-picker";
import { head } from "./committed";
import { repo } from "./repository";
import { branch } from "./state";
import { Box, BOX_BODY, Empty, Grow, NOTE, PAGE, PAGE_TITLE, TOOLBAR } from "./ui";

// --- Insights

export async function insightsView(): Promise<ReactNode> {
  const top = (
    <div className={TOOLBAR}>
      <BranchPicker />
      <h2 className={PAGE_TITLE}>Insights</h2>
    </div>
  );
  if (!head)
    return (
      <div className={PAGE}>
        {top}
        <Empty>
          <p>{showMarks(`Insights start with the first commit on ${branch}.`)}</p>
        </Empty>
      </div>
    );
  const [act, langs] = await Promise.all([repo.activity(head), repo.languages(head)]);
  const { first, last } = act;
  const tile = (label: string, value: string, note?: ReactNode) => (
    <div className={cn(PANEL, "grid gap-0.5")}>
      <span className="text-meta font-medium text-muted-foreground">{label}</span>
      <span className="text-heading">{value}</span>
      {note && <span className={NOTE}>{note}</span>}
    </div>
  );
  return (
    <div className={PAGE}>
      {top}
      <div className="grid grid-cols-4 gap-3 max-md:grid-cols-2">
        {tile("Commits", `${act.commits.toLocaleString("en")}${act.more ? "+" : ""}`, showMarks(`on ${branch}`))}
        {tile("Contributors", act.contributors.length.toLocaleString("en"), "by email")}
        {tile("First commit", first ? dayOf(first.there) : "–", isTime(first?.time) ? ago(first.time) : "")}
        {tile("Latest commit", isTime(last?.time) ? ago(last.time) : "–", last ? fullDate(last.there, "UTC") : "")}
      </div>
      <Box head={<strong className="font-medium">Commits over time</strong>}>
        <div className={BOX_BODY}>
          <Boundary of={act}>
            <CommitsChart activity={act} />
          </Boundary>
        </div>
      </Box>
      <Box
        head={
          <>
            <strong className="font-medium">Top contributors</strong>
            <Grow />
            <span className={NOTE}>by commits</span>
          </>
        }
      >
        <Boundary of={act}>
          <ContributorsList people={act.contributors} total={act.commits} limit={50} detailed />
        </Boundary>
      </Box>
      <Box
        head={
          <>
            <strong className="font-medium">Languages</strong>
            <Grow />
            <span className={NOTE}>by bytes of code</span>
          </>
        }
      >
        <div className={BOX_BODY}>
          <LanguageBar langs={langs} top={10} bytes />
        </div>
      </Box>
    </div>
  );
}
