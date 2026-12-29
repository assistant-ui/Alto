import { BookOpen01Icon, Globe02Icon, KeyboardIcon, LifebuoyIcon, LinkSquare02Icon, Logout03Icon, PaintBoardIcon, SentIcon, Settings01Icon, SmartPhone01Icon, SquareLock02Icon, UserCircleIcon } from "@hugeicons/core-free-icons";
import { Icon, Item, Line, Menu, MenuNews, MenuWho, SidebarAccount, Sub, UsageRing } from "alto-ui/kit";
import { SlackLogo } from "alto-ui/kit/logos";

const go = () => {};
const web = <Icon name={Globe02Icon} />;

export default function Account() {
  return (
    <div className="card" style={{ width: 272, padding: 0 }}>
      <div className="sidebar-foot" style={{ border: 0 }}>
        <Menu label="Account" side="top" width="trigger" trigger={<SidebarAccount name="Ana Reis" />}>
          <MenuWho name="Ana Reis" detail="Pro" />
          <Line />
          <Item icon={SentIcon} onSelect={go}>Invite a friend</Item>
          <Item icon={PaintBoardIcon} onSelect={go}>Personalization</Item>
          <Item icon={UserCircleIcon} onSelect={go}>Profile</Item>
          <Item icon={Settings01Icon} shortcut="⌘," onSelect={go}>Settings</Item>
          <Line />
          <Sub icon={LifebuoyIcon} label="Help" width={256}>
            <MenuNews
              label="What's new"
              items={[
                { label: "Collapse all projects", end: "10 Dec", onSelect: go },
                { label: "Preview suggested edits", end: "8 Dec", onSelect: go },
                { label: "Check spelling", end: "4 Dec", onSelect: go },
                { label: "Everything that changed", end: web, onSelect: go },
              ]}
            />
            <Line />
            <Item icon={SmartPhone01Icon} onSelect={go}>Set up your phone</Item>
            <Item icon={SlackLogo} onSelect={go}>Set up Slack</Item>
            <Item icon={KeyboardIcon} shortcut="⌘/" onSelect={go}>Keyboard shortcuts</Item>
            <Item icon={BookOpen01Icon} end={web} onSelect={go}>Guide</Item>
            <Item icon={SquareLock02Icon} end={<Icon name={LinkSquare02Icon} />} onSelect={go}>Privacy</Item>
          </Sub>
          <Item icon={Logout03Icon} onSelect={go}>Sign out</Item>
        </Menu>
        <UsageRing left={0.97} about="Your Pro plan" rows={[{ label: "Weekly limit", value: "97% left" }, { label: "Credits", value: "0 credits" }]}>
          <button type="button" className="mi" onClick={go}>Manage usage</button>
        </UsageRing>
      </div>
    </div>
  );
}
