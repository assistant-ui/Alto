import type { CSSProperties, KeyboardEvent } from 'react';
import { DropdownMenu, DropdownRadioGroup, DropdownRadioItem } from './dropdown-menu';
import { DOC_BLOCK_ICONS, DOC_BLOCK_LABELS, DOC_TEXT_BLOCKS, type DocBlockType } from './doc-slash-menu';
import { Icon, type IconName } from './icon';
import { cx } from './shared/cx';

/** The inline marks the toolbar can set. */
export type DocTextFormat = 'bold' | 'italic' | 'underline' | 'strike' | 'code';

const FORMATS: readonly { format: DocTextFormat; label: string; icon: IconName }[] = [
  { format: 'bold', label: 'Bold', icon: 'text-bold' },
  { format: 'italic', label: 'Italic', icon: 'text-italic' },
  { format: 'underline', label: 'Underline', icon: 'text-underline' },
  { format: 'strike', label: 'Strikethrough', icon: 'text-strikethrough' },
  { format: 'code', label: 'Code', icon: 'source-code' },
];

export interface DocSelectionToolbarProps {
  /** Which marks the selected text already has; those buttons show pressed. */
  active?: Partial<Record<DocTextFormat, boolean>>;
  /** Called with the mark whose button was pressed. */
  onFormat?: (format: DocTextFormat) => void;
  /** Whether the selection is a link; the link button shows pressed. */
  linked?: boolean;
  /** Called when the link button is pressed. The button only shows when this is given. */
  onLink?: () => void;
  /** The type of the block the selection is in. Leave it out to hide the block type menu, as for text in a table cell. */
  blockType?: DocBlockType;
  /** The types the block can turn into. Default: every text block. */
  blockTypes?: readonly DocBlockType[];
  /** Called with the type picked in the block type menu. */
  onTurnInto?: (type: DocBlockType) => void;
  /** Called when Comment is pressed. The button only shows when this is given. */
  onComment?: () => void;
  /** Called when Ask AI is pressed. The button only shows when this is given. */
  onAskAI?: () => void;
  /** Called on Escape while the toolbar has the keyboard. */
  onDismiss?: () => void;
  /** Hides the words beside the icons, for a narrow page. */
  compact?: boolean;
  /** Extra class names for the bar. */
  className?: string;
  /** Inline styles for the bar. It renders in place: where it floats is the parent's. */
  style?: CSSProperties;
}

/** The bar that floats over selected text in a document: ask the assistant, the inline marks, the block's type, and
    comment. It holds no state and does not find the selection itself: the parent mounts it, places it and says what is
    active. Pressing it does not take the selection away. Left and right arrows step through its buttons. */
export function DocSelectionToolbar({ active, onFormat, linked, onLink, blockType, blockTypes = DOC_TEXT_BLOCKS, onTurnInto, onComment, onAskAI, onDismiss, compact, className, style }: DocSelectionToolbarProps) {
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape') {
      onDismiss?.();
      return;
    }
    if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return;
    const stops = [...event.currentTarget.querySelectorAll<HTMLElement>('button:not(:disabled)')];
    const next = stops[stops.indexOf(document.activeElement as HTMLElement) + (event.key === 'ArrowRight' ? 1 : -1)];
    if (!next) return;
    event.preventDefault();
    next.focus();
  };

  const showsType = blockType != null && blockTypes.includes(blockType);

  return (
    <div
      className={cx('os-doc-seltool', compact && 'is-compact', className)}
      role="toolbar"
      aria-label="Format the selected text"
      style={style}
      onMouseDown={(event) => event.preventDefault()}
      onKeyDown={onKeyDown}
    >
      {onAskAI ? (
        <>
          <button type="button" className="os-doc-seltool-text" aria-label="Ask AI" onClick={onAskAI}>
            <Icon name="sparkles" size={16} />
            <span className="os-doc-seltool-word">Ask AI</span>
          </button>
          <span className="os-doc-seltool-sep" aria-hidden="true" />
        </>
      ) : null}
      {FORMATS.map(({ format, label, icon }) => (
        <button key={format} type="button" className="os-doc-seltool-btn" aria-label={label} title={label} aria-pressed={!!active?.[format]} onClick={() => onFormat?.(format)}>
          <Icon name={icon} size={16} />
        </button>
      ))}
      {onLink ? (
        <button type="button" className="os-doc-seltool-btn" aria-label="Link" title="Link" aria-pressed={!!linked} onClick={onLink}>
          <Icon name="link-01" size={16} />
        </button>
      ) : null}
      {showsType ? (
        <>
          <span className="os-doc-seltool-sep" aria-hidden="true" />
          <DropdownMenu
            label="Block type"
            width={200}
            trigger={
              <button type="button" className="os-doc-seltool-text os-doc-seltool-type" aria-label={`Block type: ${DOC_BLOCK_LABELS[blockType]}`}>
                <Icon name={DOC_BLOCK_ICONS[blockType]} size={16} />
                <span className="os-doc-seltool-word">{DOC_BLOCK_LABELS[blockType]}</span>
                <Icon name="arrow-down-01" size={14} />
              </button>
            }
          >
            <DropdownRadioGroup label="Turn into" value={blockType} onChange={(next) => onTurnInto?.(next as DocBlockType)}>
              {blockTypes.map((type) => (
                <DropdownRadioItem key={type} value={type} icon={DOC_BLOCK_ICONS[type]} closeOnSelect>
                  {DOC_BLOCK_LABELS[type]}
                </DropdownRadioItem>
              ))}
            </DropdownRadioGroup>
          </DropdownMenu>
        </>
      ) : null}
      {onComment ? (
        <>
          <span className="os-doc-seltool-sep" aria-hidden="true" />
          <button type="button" className="os-doc-seltool-text" aria-label="Comment" onClick={onComment}>
            <Icon name="comment-add-01" size={16} />
            <span className="os-doc-seltool-word">Comment</span>
          </button>
        </>
      ) : null}
    </div>
  );
}
