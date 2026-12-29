import { File01Icon, Folder01Icon, Globe02Icon, Image01Icon, NoteEditIcon, Wrench01Icon } from "@hugeicons/core-free-icons";
import { AgentDots, Bubbles, Composer, EffortBars, Item, Line, Menu, Sub, TrayButton, UsageRing, type ComposerFile } from "alto-ui/kit";
import { ClaudeLogo, GeminiLogo, GrokLogo, OpenaiLogo } from "alto-ui/kit/logos";
import { useEffect, useState } from "react";
import rooftops from "./places/rooftops.jpg";

const MODELS = [
  { name: "Claude Haiku 5.5", icon: ClaudeLogo },
  { name: "GPT-5 mini", icon: OpenaiLogo },
  { name: "Gemini 3.8 Flash", icon: GeminiLogo },
  { name: "Grok 4.3", icon: GrokLogo },
];
const EFFORTS = ["Low", "Medium", "High"];
const TOOLS = [
  { id: "image", label: "Make a picture", icon: Image01Icon, color: "#7c4dcf" },
  { id: "web", label: "Search the web", icon: Globe02Icon, color: "#2f6fe0" },
  { id: "doc", label: "Write a doc", icon: NoteEditIcon, color: "#d9730d" },
];
const HINTS = ["Ask anything, or pick a tool below", "Describe a picture and it's drawn here", "Ask for a doc and it opens beside the chat"];
const SAID = "Find us a table for six in Alfama on Friday, somewhere with music".split(" ");

export default function Chat() {
  const [text, setText] = useState("");
  const [files, setFiles] = useState<ComposerFile[]>([{ id: "rooftops", name: "Rooftops.jpg", image: rooftops }]);
  const [picked, setPicked] = useState(["web"]);
  const [model, setModel] = useState(MODELS[0]!);
  const [effort, setEffort] = useState(1);
  const [project, setProject] = useState<string>();
  const [talk, setTalk] = useState<{ id: string; mine?: boolean; text: string }[]>([]);
  const [answering, setAnswering] = useState(false);
  /** Tenths of a second since the microphone was turned on. */
  const [heard, setHeard] = useState<number>();

  useEffect(() => {
    if (!answering) return;
    const done = setTimeout(() => {
      setTalk((was) => [...was, { id: crypto.randomUUID(), text: "On it. I'll have three to choose from in a minute." }]);
      setAnswering(false);
    }, 2500);
    return () => clearTimeout(done);
  }, [answering]);
  // Stands in for what the browser hears.
  useEffect(() => {
    if (heard === undefined) return;
    const next = setTimeout(() => {
      setHeard(heard + 1);
      const word = heard % 3 === 2 && SAID[(heard - 2) / 3];
      if (word) setText((was) => (was ? `${was} ${word}` : word));
    }, 100);
    return () => clearTimeout(next);
  }, [heard]);

  const send = () => {
    setTalk([...talk, { id: crypto.randomUUID(), mine: true, text: text.trim() || files.map((f) => f.name).join(", ") }]);
    setText("");
    setFiles([]);
    setHeard(undefined);
    setAnswering(true);
  };
  return (
    <div style={{ display: "grid", justifyItems: "center", gap: 24, width: "min(600px, 100%)" }}>
      {talk.length ? (
        <Bubbles label="Chat" messages={talk} typing={answering} />
      ) : (
        <div style={{ display: "grid", justifyItems: "center", gap: 14, textAlign: "center" }}>
          <AgentDots size={52} looking={!!text} />
          <h2 style={{ font: "400 24px/30px var(--font)" }}>{text ? "I'm listening" : "Where to next?"}</h2>
        </div>
      )}
      <Composer
        text={text}
        hints={talk.length ? ["Ask a follow-up"] : HINTS}
        files={files}
        tools={TOOLS.filter((t) => picked.includes(t.id))}
        listening={heard === undefined ? undefined : { seconds: heard / 10, level: heard / 3 < SAID.length ? 0.35 + 0.5 * Math.abs(Math.sin(heard * 1.7)) : 0.04 }}
        docked={talk.length > 0}
        onText={setText}
        onSend={send}
        onStop={answering ? () => setAnswering(false) : undefined}
        onFiles={(added) => setFiles([...files, ...added.map((f) => ({ id: crypto.randomUUID(), name: f.name, icon: File01Icon, image: f.type.startsWith("image/") ? URL.createObjectURL(f) : undefined }))])}
        onRemoveFile={(id) => setFiles(files.filter((f) => f.id !== id))}
        onRemoveTool={(id) => setPicked(picked.filter((p) => p !== id))}
        onDictate={() => setHeard(heard === undefined ? 0 : undefined)}
        onVoice={() => {}}
        trayEnd={<UsageRing label="Room in this chat" left={0.82} about="What the model can keep in mind" rows={[{ label: "This chat", left: 0.82 }]} />}
        tray={
          <>
            <Menu label="Model" side="top" width={220} trigger={<TrayButton on icon={model.icon} label={model.name} end={<EffortBars level={effort + 1} />} />}>
              {MODELS.map((m) => (
                <Item key={m.name} icon={m.icon} checked={m === model} onSelect={() => setModel(m)}>
                  {m.name}
                </Item>
              ))}
              <Line />
              <Sub label="Effort" width={150}>
                {EFFORTS.map((name, i) => (
                  <Item key={name} checked={i === effort} onSelect={() => setEffort(i)}>
                    {name}
                  </Item>
                ))}
              </Sub>
            </Menu>
            <Menu label="Tools" side="top" width={200} trigger={<TrayButton icon={Wrench01Icon} label="Tools" />}>
              {TOOLS.map((t) => (
                <Item key={t.id} keepOpen icon={t.icon} checked={picked.includes(t.id)} onSelect={() => setPicked(picked.includes(t.id) ? picked.filter((p) => p !== t.id) : [...picked, t.id])}>
                  {t.label}
                </Item>
              ))}
            </Menu>
            <Menu label="Project" side="top" width={180} trigger={<TrayButton icon={Folder01Icon} label={project ?? "Project"} />}>
              {["Lisbon in May", "Studio move"].map((name) => (
                <Item key={name} checked={name === project} onSelect={() => setProject(name === project ? undefined : name)}>
                  {name}
                </Item>
              ))}
            </Menu>
          </>
        }
      />
    </div>
  );
}
