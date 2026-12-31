import { useEffect, useState } from "react";
import { useNavigate } from "react-router";
import { ghostButton } from "../components/button";
import { Icon } from "../components/icon";
import { LIBRARY_PATH } from "../shell/tabs/tab-ids";
import { noticeLook } from "./drafts/guest-draft";
import { STAYS_HERE } from "./move-to-host";

/** Over the page of a file made on this device that the cloud wouldn't take (move-to-host.ts): in the cloud's words. */
export function StaysHere({ id }: { id: string }) {
  const navigate = useNavigate();
  const [words, setWords] = useState<string>();
  useEffect(() => {
    const hear = (e: Event) => {
      const { file, words } = (e as CustomEvent<{ file: string; words: string }>).detail;
      if (file === id) setWords(words);
    };
    window.addEventListener(STAYS_HERE, hear);
    return () => window.removeEventListener(STAYS_HERE, hear);
  }, [id]);
  if (!words) return null;
  return (
    <div className={noticeLook} role="status" data-stays-here="">
      <span>This file is only on this device. {words}</span>
      {/* Where the cloud's words send the person to delete some. */}
      {/\bTrash\b/.test(words) && (
        <button type="button" className={`${ghostButton} max-sm:row-start-2 max-sm:justify-self-start max-sm:-ml-2.5`} onClick={() => navigate(LIBRARY_PATH)}>
          Library
        </button>
      )}
      <button type="button" className={`${ghostButton} max-sm:row-start-1 max-sm:col-start-2 max-sm:self-start`} aria-label="Close" onClick={() => setWords(undefined)}>
        <Icon name="cancel-01" size={14} />
      </button>
    </div>
  );
}
