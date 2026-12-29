import { Accordion } from "alto-ui/kit";

const QUESTIONS = [
  { value: "files", label: "Which files can I attach?", content: "Documents, spreadsheets, images and code, up to 30 MB each. One conversation holds up to 20 files." },
  { value: "see", label: "Who can see my conversations?", content: "Only you, until you share one. You can stop sharing it at any time." },
  { value: "plans", label: "Can I change plans later?", content: "Yes. A bigger plan starts at once, and a smaller one with your next bill." },
];

export default function Questions() {
  return (
    <div style={{ width: "min(320px, 100%)" }}>
      <Accordion items={QUESTIONS} open={["files"]} />
    </div>
  );
}
