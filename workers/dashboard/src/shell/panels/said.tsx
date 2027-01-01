import { useEffect, useMemo, useState } from "react";
import { Toasts, type Toast } from "alto-ui/kit/toasts";
import { hearSaid } from "./say";
import { useToldToast } from "../../agents/assistant/told";
import { useUpdateToast } from "../../apps/updates/update";

/** A page's own toast, in the shell's one list of them: two lists would lie over each other. */
const OF_PAGE = "alto:page-toast";
type OfPage = { toast: Toast; onClose: () => void } | null;
const tell = (detail: OfPage) => window.dispatchEvent(new CustomEvent<OfPage>(OF_PAGE, { detail }));
export function PageToast({ toast, onClose }: { toast: Toast | null; onClose: () => void }) {
  useEffect(() => {
    if (!toast) return;
    tell({ toast, onClose });
    return () => void tell(null);
    // Its close is the same for as long as the toast is.
  }, [toast]);
  return null;
}

/** What the shell says, at the top of the page: a new version that waits (not over an app, `overApp`), words Chat hasn't taken, what is going on for as long as it does, a page's own, and one thing just done. */
export function Said({ overApp }: { overApp: boolean }) {
  const [message, setMessage] = useState<Toast | null>(null);
  const [going, setGoing] = useState<Toast[]>([]);
  const [page, setPage] = useState<OfPage>(null);
  const update = useUpdateToast(overApp);
  const told = useToldToast();
  useEffect(() => {
    let last = 0;
    const onPage = (e: Event) => setPage((e as CustomEvent<OfPage>).detail);
    window.addEventListener(OF_PAGE, onPage);
    const off = hearSaid(
      (word) => setMessage({ id: ++last, ...word }),
      ({ text, cancel }) => {
        const id = ++last;
        setGoing((all) => [...all, { id, text, busy: true, ...(cancel && { action: { label: "Cancel", run: cancel } }) }]);
        return () => setGoing((all) => all.filter((t) => t.id !== id));
      },
    );
    return () => {
      window.removeEventListener(OF_PAGE, onPage);
      off();
    };
  }, []);
  useEffect(() => {
    if (!message) return;
    const t = setTimeout(() => setMessage(null), message.problem || message.text.length > 50 ? 6000 : 2500);
    return () => clearTimeout(t);
  }, [message]);
  // One list for the same messages: Toasts takes a new list as a change.
  const toasts = useMemo(() => [update.toast, told.toast, ...going, page?.toast, message].filter((t) => !!t), [update.toast, told.toast, going, page, message]);
  const close = (id: number) => {
    if (id === update.toast?.id) update.onClose();
    else if (id === told.toast?.id) told.onClose();
    else if (id === page?.toast.id) page.onClose();
    else {
      setGoing((all) => all.filter((t) => t.id !== id));
      setMessage((m) => (m?.id === id ? null : m));
    }
  };
  return <Toasts toasts={toasts} top="calc(var(--header-h) + 8px)" onClose={close} />;
}
