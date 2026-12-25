// /chat and /chat/<conversation>, where Alto's own chat was a page (Dev.tsx): the person's assistant opens in a tab of its
// own, Chat at that conversation. Signed out, the page says what Chat is and why it takes an account; only its button goes to the
// sign-in, which comes back here.
import { useEffect, useState } from "react";
import { useNavigate, useParams } from "react-router";
import { AltoFace } from "../components/AltoFace";
import { PageSkeleton } from "../components/SkeletonReveal";
import { Button, ghostButton } from "../components/Button";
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
    if (!ready || account === "signed-out") return;
    let gone = false;
    setProblem(undefined);
    void (async () => {
      const app = assistant!.app ?? (await addChat());
      const id = await openApp(app.id);
      if (!gone && id) openAt({ id, path: thread && assistant!.own ? `/c/${thread}` : "/" }, (to) => navigate(to, { replace: true }));
    })().catch((e: unknown) => !gone && setProblem(e instanceof Error ? e.message : String(e)));
    return () => void (gone = true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, account, assistant?.did, thread, turn]);
  if (account === "signed-out")
    return (
      <div className={appMessage}>
        <AltoFace size={56} />
        <h2>Chat</h2>
        <p>Say what you want to make, and Chat makes the app. It keeps your conversations in your account, so you need one.</p>
        <Button onClick={() => signIn(location.pathname)}>Log in</Button>
      </div>
    );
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
