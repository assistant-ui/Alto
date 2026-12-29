import { ChoiceField, Icon, Settings, SettingsRow, SettingsSection, Switch } from "alto-ui/kit";
import { CursorIconLogo, VscodeLogo } from "alto-ui/kit/logos";
import { useState } from "react";

export default function General() {
  const [on, setOn] = useState({ workspace: true, full: false, bar: true });
  const [editor, setEditor] = useState("cursor");
  const [language, setLanguage] = useState("auto");
  return (
    <div style={{ width: "min(720px, 100%)" }}>
      <Settings name="General" about="Your language, and what the app may do">
        <SettingsSection name="Permissions">
          <SettingsRow label="Work in its own folder" about="It can read and edit files in its folder, and asks before it goes anywhere else.">
            <Switch on={on.workspace} onChange={(workspace) => setOn({ ...on, workspace })} />
          </SettingsRow>
          <SettingsRow label="Full access" about="It can edit any file on this computer and run commands without asking. That can lose files or let them out.">
            <Switch on={on.full} onChange={(full) => setOn({ ...on, full })} />
          </SettingsRow>
        </SettingsSection>
        <SettingsSection name="App">
          <SettingsRow label="Folder for new chats" about="Where chats outside a project keep their files">
            <code>~/Documents/Chats</code>
            <button type="button" className="outline-btn">Change</button>
          </SettingsRow>
          <SettingsRow label="Open files in" about="Where files and folders open">
            <ChoiceField
              value={editor}
              options={[
                { value: "cursor", label: "Cursor", media: <Icon name={CursorIconLogo} size={16} /> },
                { value: "code", label: "VS Code", media: <Icon name={VscodeLogo} size={16} /> },
              ]}
              onChange={setEditor}
            />
          </SettingsRow>
          <SettingsRow label="Language" about="For menus and buttons">
            <ChoiceField value={language} options={[{ value: "auto", label: "Same as this computer" }, { value: "en", label: "English" }, { value: "pt", label: "Português" }]} onChange={setLanguage} />
          </SettingsRow>
          <SettingsRow label="Show in the menu bar" about="It stays there when its window is closed">
            <Switch on={on.bar} onChange={(bar) => setOn({ ...on, bar })} />
          </SettingsRow>
        </SettingsSection>
      </Settings>
    </div>
  );
}
