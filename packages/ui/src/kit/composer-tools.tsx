// What a message is asked with, picked in the Composer, and in other fields a tool is picked for: Alto's new tab.
import type { CSSProperties } from "react";
import { Icon, type AnyIcon } from "./icons";
import { keep } from "./keep";
import "./composer-tools.css";

export type ComposerTool = { id: string; label: string; icon: AnyIcon; color?: string };

/** Each in its color. */
export const ComposerTools = ({ tools, onRemove }: { tools: ComposerTool[]; onRemove?: (id: string) => void }) => (
  <div className="composer-tools">
    {tools.map((tool) => (
      <span key={tool.id} style={tool.color ? ({ "--color": tool.color } as CSSProperties) : undefined}>
        <Icon name={tool.icon} size={14} />
        {tool.label}
        {onRemove && <Remove name={tool.label} onClick={() => onRemove(tool.id)} />}
      </span>
    ))}
  </div>
);

/** Takes a tool, or a file, off a message. The second press of two may be on the next one, which has moved there. */
export const Remove = ({ name, onClick }: { name: string; onClick: () => void }) => (
  <button type="button" className="composer-remove" aria-label={`Remove ${name}`} onMouseDown={keep} onClick={(e) => e.detail < 2 && onClick()}>
    <Icon name="close" size={9} />
  </button>
);
