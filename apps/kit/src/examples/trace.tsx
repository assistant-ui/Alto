import { AiBrain01Icon, ComputerTerminal01Icon, FileEditIcon, Globe02Icon } from "@hugeicons/core-free-icons";
import { Trace, TraceStep } from "alto-ui/kit";

export default function Steps() {
  return (
    <div style={{ width: "min(440px, 100%)" }}>
      <Trace>
        <TraceStep icon={AiBrain01Icon} title="Thought about the failing build" note="5s">
          The lockfile is older than package.json, so a frozen install can't work.
        </TraceStep>
        <TraceStep icon={ComputerTerminal01Icon} title="Compared the last commit" defaultOpen>
          <pre>{"package.json | 2 +-\n1 file changed, 1 insertion(+), 1 deletion(-)"}</pre>
        </TraceStep>
        <TraceStep icon={ComputerTerminal01Icon} title="Couldn't install the packages" status="failed">
          <pre>ERR_PNPM_OUTDATED_LOCKFILE</pre>
        </TraceStep>
        <TraceStep icon={Globe02Icon} title="Used 2 sources">
          <Trace>
            <TraceStep title="pnpm install" note="pnpm.io" href="https://pnpm.io/cli/install" />
            <TraceStep title="Settings" note="pnpm.io" href="https://pnpm.io/settings" />
          </Trace>
        </TraceStep>
        <TraceStep icon={FileEditIcon} title="Updating pnpm-lock.yaml" status="running" />
        <TraceStep icon={ComputerTerminal01Icon} title="Run the tests" status="waiting" />
      </Trace>
    </div>
  );
}
