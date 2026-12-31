import { alto } from "@alto-os/sdk";
import { Compose, EmailList, Mail } from "./mail";
import { message, summaries } from "./screens";

const { screen, openScreen } = alto.experimental;
const site = alto.experimental.site<{ saveDraft(input: { body: string }): void }>();

const views = {
  EmailList: screen({
    input: summaries,
    render: ({ input }) => <EmailList input={input} />,
  }),
  Compose: screen({
    input: message,
    actions: {
      saveDraft(draft, body: string) {
        const edited = message.parse({ ...draft, body });
        return site.call("saveDraft", { body: edited.body });
      },
    },
    render: ({ input, actions }) => <Compose input={input} save={actions.saveDraft} />,
  }),
};

export const openMail = () => openScreen(views, () => <Mail />);
