import { ConversationSearch, type SearchHit } from "alto-ui/kit";
import { useState } from "react";

const MESSAGES = ["The tram to the old town leaves every ten minutes.", "Is the last tram before midnight?", "We could walk back, it is downhill.", "Take tram 28 early, before the crowds.", "Dinner is a short walk from the tram stop."];

function find(words: string): SearchHit[] {
  if (!words.trim()) return [];
  return MESSAGES.flatMap((text, i) => {
    const at = text.toLowerCase().indexOf(words.trim().toLowerCase());
    const end = at + words.trim().length;
    return at < 0 ? [] : [{ id: String(i), before: text.slice(0, at), match: text.slice(at, end), after: text.slice(end), at: i / (MESSAGES.length - 1) }];
  });
}

export default function Find() {
  const [words, setWords] = useState("tram");
  const [current, setCurrent] = useState(1);
  return (
    <div style={{ width: "min(400px, 100%)", minHeight: 80 }}>
      <ConversationSearch
        value={words}
        hits={find(words)}
        current={current}
        onChange={(to) => {
          setWords(to);
          setCurrent(0);
        }}
        onCurrent={setCurrent}
        onClose={() => setWords("")}
      />
    </div>
  );
}
