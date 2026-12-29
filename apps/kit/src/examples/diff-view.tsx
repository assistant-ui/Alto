import { AppName, DiffView, Layers, PromptBox, PullRequestCard } from "alto-ui/kit";
import { GithubLogo } from "alto-ui/kit/logos";

const BEFORE = `export async function captureLead(form) {
  const lead = leadSchema.parse(form);
  db.leads.create({ data: lead });
  return { success: true };
}`;
const AFTER = `export async function captureLead(form) {
  const lead = leadSchema.parse(form);
  try {
    await db.leads.create({ data: lead });
    return { success: true };
  } catch (error) {
    queueFailureAlert(error);
    throw error;
  }
}`;

export default function Fix() {
  return (
    <Layers
      front={
        <>
          <PullRequestCard state="Pull request opened" number={128} title="Fix dropped form submissions" href="https://github.com" checks="passed" about="Tests passed · Ready for review" />
          <PromptBox onSend={() => {}} onSpeak={() => {}}>
            Fix dropped form submissions, add alerts for failures, test the fix, and open a <AppName icon={GithubLogo}>GitHub</AppName> PR.
          </PromptBox>
        </>
      }
    >
      <DiffView branch="fix/lead-capture" project="studio/website" file="src/leads/lead-capture.ts" from={40} before={BEFORE} after={AFTER} />
      <div style={{ height: 120 }} />
    </Layers>
  );
}
