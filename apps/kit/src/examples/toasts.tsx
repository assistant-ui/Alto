import { Icon, ToastCard, Toasts, type Toast } from "alto-ui/kit";
import { GmailLogo } from "alto-ui/kit/logos";
import { useState } from "react";
import rooftops from "./places/rooftops.jpg";

const KINDS: Omit<Toast, "id">[] = [
  { good: true, text: "Plan saved" },
  { text: "Lisbon in May moved to the bin", media: <img src={rooftops} alt="" />, action: { label: "Undo", run: () => {} } },
  { busy: true, text: "Adding 12 pictures", detail: "About a minute left" },
  { problem: true, text: "That picture is too large", detail: "Use one under 10 MB", action: { label: "Change", run: () => {} } },
  { text: "Ben sent the hotel booking", detail: "Two nights in Sintra", media: <Icon name={GmailLogo} size={22} />, action: { label: "Open", run: () => {} } },
];

export default function Messages() {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [next, setNext] = useState(0);
  return (
    <div style={{ display: "grid", justifyItems: "center", gap: 12, width: "100%" }}>
      {KINDS.map((toast) => (
        <ToastCard key={toast.text} toast={toast} onClose={() => {}} />
      ))}
      <button
        type="button"
        className="muted-btn"
        style={{ marginTop: 8 }}
        onClick={() => {
          setToasts([{ id: Date.now(), ...KINDS[next % KINDS.length]! }]);
          setNext(next + 1);
        }}
      >
        Show one
      </button>
      <Toasts toasts={toasts} onClose={() => setToasts([])} />
    </div>
  );
}
