import { Add01Icon, MoreHorizontalIcon } from "@hugeicons/core-free-icons";
import { IconButton, Item, ListRow, Menu } from "alto-ui/kit";
import { GmailLogo, GoogleCalendarLogo, GoogleDriveLogo, SlackLogo } from "alto-ui/kit/logos";
import { useState } from "react";

const APPS = [
  { title: "Gmail", about: "Read and manage your inbox", icon: GmailLogo },
  { title: "Google Drive", about: "Docs, sheets and slides", icon: GoogleDriveLogo },
  { title: "Google Calendar", about: "Manage events", icon: GoogleCalendarLogo },
  { title: "Slack", about: "Triage channels and mentions", icon: SlackLogo },
];

export default function Apps() {
  const [added, setAdded] = useState(["Gmail", "Google Drive"]);
  return (
    <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(260px, 100%), 1fr))", columnGap: 32, rowGap: 8, width: "100%" }}>
      {APPS.map((app) => (
        <ListRow
          key={app.title}
          {...app}
          action={
            added.includes(app.title) ? (
              <Menu label={app.title} align="end" trigger={<IconButton icon={MoreHorizontalIcon} label={`More for ${app.title}`} />}>
                <Item onSelect={() => setAdded(added.filter((title) => title !== app.title))}>Remove</Item>
              </Menu>
            ) : (
              <IconButton icon={Add01Icon} label={`Add ${app.title}`} onClick={() => setAdded([...added, app.title])} />
            )
          }
        />
      ))}
    </div>
  );
}
