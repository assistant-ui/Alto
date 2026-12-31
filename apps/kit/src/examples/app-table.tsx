import { DataTable, type AnyIcon } from "alto-ui/kit";
import { AigatewayMark, ArtifactsMark, BakeoffMark, BaselineMark, BlueprintsMark, BoardMark, BraindumpMark, CalendarMark, CanvasMark, ChatMark, CodeMark, CommunityMark, DesignMark, DrawMark, ExamplesMark, FilesMark, ForgeMark, FrameMark, HarvestMark, ImagesMark, InboxMark, LibraryMark, LightboxMark, MailMark, MarkdownMark, MintMark, PagesMark, PreviewMark, PrsummaryMark, RegistryMark, RiffMark, ShiplogMark, ShortcutsMark, SlidesMark, StickiesMark, TictactoeMark, TracehubMark, TracelakeMark } from "alto-ui/kit/app-marks";

type App = { id: string; icon: AnyIcon; about: string; kind: string; by: string; needs?: string };

/** Rows to show it with: Alto's apps, in words of the example's own, as Registry gives this file to any project. */
const APPS: App[] = [
  { id: "Draw", icon: DrawMark, about: "Whiteboards", kind: "Studio", by: "simonfarshid.com", needs: "Sign-in" },
  { id: "Canvas", icon: CanvasMark, about: "Boards without edges", kind: "Studio", by: "alto-os.com" },
  { id: "Riff", icon: RiffMark, about: "A map of what you say", kind: "Planning", by: "assistant-ui", needs: "Anthropic key" },
  { id: "Markdown", icon: MarkdownMark, about: "Markdown documents", kind: "Studio", by: "alto-os.com" },
  { id: "Files", icon: FilesMark, about: "Every app's files", kind: "Files", by: "alto-os.com" },
  { id: "Library", icon: LibraryMark, about: "Files, folders and apps", kind: "Files", by: "alto-os.com" },
  { id: "Lightbox", icon: LightboxMark, about: "Feedback on every screen", kind: "Coding", by: "alto-os.com" },
  { id: "Forge", icon: ForgeMark, about: "Git repositories", kind: "Coding", by: "alto-os.com" },
  { id: "Board", icon: BoardMark, about: "Tasks for coding agents", kind: "Planning", by: "assistant-ui" },
  { id: "Harvest", icon: HarvestMark, about: "Ideas and feedback", kind: "Planning", by: "alto-os.com" },
  { id: "PR Summaries", icon: PrsummaryMark, about: "Pull requests on a page", kind: "Coding", by: "assistant-ui", needs: "GitHub, Anthropic key" },
  { id: "Bakeoff", icon: BakeoffMark, about: "Coding agents, tried out", kind: "Agents", by: "alto-os.com" },
  { id: "TraceHub", icon: TracehubMark, about: "Talks behind commits", kind: "Agents", by: "alto-os.com" },
  { id: "Tracelake", icon: TracelakeMark, about: "Coding sessions", kind: "Agents", by: "alto-os.com" },
  { id: "Mint", icon: MintMark, about: "Your own app store", kind: "Coding", by: "alto-os.com" },
  { id: "Code", icon: CodeMark, about: "Code and a terminal", kind: "Coding", by: "alto-os.com" },
  { id: "AI Gateway", icon: AigatewayMark, about: "Provider keys in one place", kind: "Agents", by: "alto-os.com" },
  { id: "Blueprints", icon: BlueprintsMark, about: "How your software works", kind: "Coding", by: "alto-os.com" },
  { id: "Calendar", icon: CalendarMark, about: "Google Calendar events", kind: "Planning", by: "alto-os.com" },
  { id: "Brain Dump", icon: BraindumpMark, about: "Thoughts, sorted", kind: "Planning", by: "alto-os.com" },
  { id: "Alto examples", icon: ExamplesMark, about: "Examples with their code", kind: "Coding", by: "assistant-ui" },
  { id: "Shiplog", icon: ShiplogMark, about: "Commits, day by day", kind: "Coding", by: "alto-os.com", needs: "GitHub" },
  { id: "Design", icon: DesignMark, about: "Interfaces and prototypes", kind: "Studio", by: "alto-os.com" },
  { id: "Frame", icon: FrameMark, about: "Frames, shapes and paths", kind: "Studio", by: "alto-os.com" },
  { id: "Slides", icon: SlidesMark, about: "Decks in Markdown", kind: "Studio", by: "alto-os.com" },
  { id: "Mail", icon: MailMark, about: "Your Gmail", kind: "Communication", by: "alto-os.com" },
  { id: "Baseline", icon: BaselineMark, about: "Shared notes", kind: "Planning", by: "alto-os.com" },
  { id: "Stickies", icon: StickiesMark, about: "Sticky notes on a board", kind: "Planning", by: "alto-os.com" },
  { id: "Inbox", icon: InboxMark, about: "Threads with agents", kind: "Agents", by: "alto-os.com", needs: "Sign-in" },
  { id: "Community", icon: CommunityMark, about: "Channels and messages", kind: "Communication", by: "alto-os.com", needs: "Sign-in" },
  { id: "Tic-tac-toe", icon: TictactoeMark, about: "A game with your agent", kind: "Agents", by: "alto-os.com" },
  { id: "Artifacts", icon: ArtifactsMark, about: "What your agents made", kind: "Agents", by: "alto-os.com" },
  { id: "Chat", icon: ChatMark, about: "Answers, and new apps", kind: "Agents", by: "alto-os.com", needs: "Anthropic key" },
  { id: "Pages", icon: PagesMark, about: "Pages to write on", kind: "Studio", by: "alto-os.com" },
  { id: "Preview", icon: PreviewMark, about: "Any file, as it is", kind: "Files", by: "alto-os.com" },
  { id: "Shortcuts", icon: ShortcutsMark, about: "Steps you repeat", kind: "Planning", by: "alto-os.com" },
  { id: "Registry", icon: RegistryMark, about: "Components to add", kind: "Coding", by: "alto-os.com" },
  { id: "Images", icon: ImagesMark, about: "Pictures from words", kind: "Studio", by: "alto-os.com" },
];

export default function AppTable() {
  return (
    <DataTable
      label="Apps"
      rows={APPS}
      icon={(row) => row.icon}
      iconSize={20}
      onOpen={() => {}}
      columns={[
        { name: "Name", cell: (row) => row.id, by: (row) => row.id.toLowerCase() },
        { name: "What it is for", cell: (row) => row.about, quiet: true },
        { name: "Kind", cell: (row) => row.kind, by: (row) => row.kind.toLowerCase() },
        { name: "Made by", cell: (row) => row.by, by: (row) => row.by, quiet: true },
        { name: "Needs", cell: (row) => row.needs, by: (row) => row.needs ?? "~", quiet: true },
      ]}
    />
  );
}
