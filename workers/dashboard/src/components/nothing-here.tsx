import type { ReactNode } from "react";
import { useNavigate } from "react-router";
import { shareOpen } from "./looks";

/** What an address that names nothing shows. `children`: why. */
export function NothingHere({ children }: { children: ReactNode }) {
  const navigate = useNavigate();
  return (
    <div className={shareOpen} role="alert">
      <h2>Nothing is here</h2>
      <p>{children}</p>
      <button type="button" onClick={() => navigate("/", { replace: true })}>
        Go to Home
      </button>
    </div>
  );
}
