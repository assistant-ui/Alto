import type { MouseEvent } from "react";
import { useLocation, useNavigate } from "react-router";

/** Goes Home, and from Home with no second step of history. A link's press as its onClick, or a menu's pick; one that asks for a new tab is the browser's. */
export function useGoHome(): (e?: MouseEvent) => void {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  return (e) => {
    if (e?.metaKey || e?.ctrlKey || e?.shiftKey || e?.altKey) return;
    e?.preventDefault();
    navigate("/", { replace: pathname === "/" });
  };
}
