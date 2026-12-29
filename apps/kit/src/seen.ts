import { useEffect, useRef, useState } from "react";

/** Whether an example is in sight, so that what it shows happening starts then. */
export function useSeen() {
  const node = useRef<HTMLDivElement>(null);
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    const observer = new IntersectionObserver(([entry]) => setSeen(entry!.isIntersecting), { threshold: 0.8 });
    observer.observe(node.current!);
    return () => observer.disconnect();
  }, []);
  return [node, seen] as const;
}
