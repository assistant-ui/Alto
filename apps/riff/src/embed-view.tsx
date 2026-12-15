import { useEffect, useMemo, useState } from "react";
import { MapLayout } from "@/components/map-layout";
import { SubjectTimeline } from "@/components/timeline/subject-timeline";
import { ScrollArea } from "@/components/ui/scroll-area";
import { type EmbeddedSession, parentOrigin, readEmbedMessage } from "@/lib/embed";
import { buildTimeline } from "@/lib/timeline";

/**
 * /embed (lib/embed.ts): another page frames Riff and sends it one finished conversation, shown read-only: the
 * timeline, subjects and transcript, with no recording, commands or model. Nothing is stored, not even the
 * transcript panel's open state or width.
 */
export function EmbedApp() {
  const [session, setSession] = useState<EmbeddedSession | null>(null);
  useEffect(() => {
    const origin = parentOrigin();
    if (!origin) return;
    const onMessage = (event: MessageEvent) => {
      if (event.source !== window.parent || event.origin !== origin) return;
      const read = readEmbedMessage(event.data);
      if (!read) return;
      if (read === "invalid") return window.parent.postMessage({ type: "riff:embed-failed", error: "Riff couldn't read that conversation." }, origin);
      setSession(read);
      document.title = `${read.title} · Riff`;
    };
    window.addEventListener("message", onMessage);
    window.parent.postMessage({ type: "riff:embed-ready" }, origin);
    return () => window.removeEventListener("message", onMessage);
  }, []);
  return session ? <EmbedView session={session} /> : null;
}

function EmbedView({ session }: { session: EmbeddedSession }) {
  const { subjects, timeline, transcript, speakerName } = session;
  const [selectionSlot, setSelectionSlot] = useState<HTMLElement | null>(null);
  const blocks = useMemo(() => buildTimeline(subjects, timeline), [subjects, timeline]);
  return (
    <MapLayout
        remember={false}
        subjects={subjects}
        blocks={blocks}
        controls={<span ref={setSelectionSlot} className="contents" />}
        panel={{ transcript, partial: null, processed: transcript.length, runs: [], speakerName }}
      >
        {({ jumpTo, openSubject }) => (
          <ScrollArea className="min-h-0 flex-1" aria-label="Subjects discussed">
            <div className="px-4">
              {subjects.length === 0 ? (
                <p className="mt-16 text-center text-sm text-muted-foreground">No subjects on this map.</p>
              ) : (
                <SubjectTimeline
                  blocks={blocks}
                  transcript={transcript}
                  onJump={jumpTo}
                  onOpenSubject={openSubject}
                  selectionSlot={selectionSlot}
                  inset="pt-16 pb-8"
                />
              )}
            </div>
          </ScrollArea>
        )}
    </MapLayout>
  );
}
