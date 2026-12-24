// /chat and /chat/<conversation>, where Alto's own chat was a page (Dev.tsx): the person's assistant opens in a tab of its
// own, Chat at that conversation. Signed out, sign-in comes first and comes back here.
import { useEffect, useState } from "react";
import { useNavigate, useParams } from "react-router";
import { PageSkeleton } from "../components/SkeletonReveal";
import { ghostButton } from "../components/Button";
import { appLoading, appMessage } from "../components/looks";
import { addChat, useAssistant } from "../lib/assistant";
import { useAccount } from "../lib/cloud";
import { openApp } from "../lib/files";
import { openAt } from "../lib/opening";
import { signIn } from "../lib/sign-in";

export function ChatOpen() {
  const { thread } = useParams();
  const navigate = useNavigate();
  const assistant = useAssistant();
  const account = useAccount().status;
  const [problem, setProblem] = useState<string>();
  const [turn, setTurn] = useState(0);
  // Until who it is has been read; Chat being added changes it once more, which is no second open.
  const ready = !!assistant && account !== "loading";
  useEffect(() => {
    if (!ready) return;
    if (account === "signed-out") return signIn(location.pathname);
    let gone = false;
    setProblem(undefined);
    void (async () => {
      const app = assistant!.app ?? (await addChat());
      const id = await openApp(app.id);
      if (!gone && id) openAt({ id, path: thread && assistant!.chat ? `/c/${thread}` : "/" }, (to) => navigate(to, { replace: true }));
    })().catch((e: unknown) => !gone && setProblem(e instanceof Error ? e.message : String(e)));
    return () => void (gone = true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, account, assistant?.did, thread, turn]);
  return problem ? (
    <div className={appMessage} role="alert">
      <p>{problem}</p>
      <button type="button" className={ghostButton} onClick={() => setTurn((n) => n + 1)}>
        Try again
      </button>
    </div>
  ) : (
    <div className={`${appMessage} ${appLoading}`} role="status" aria-label="Opening the chat">
      <PageSkeleton />
    </div>
  );
}
