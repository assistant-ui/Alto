import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent } from 'react';
import { DropdownItem, DropdownMenu, DropdownRadioGroup, DropdownRadioItem, DropdownSub } from './dropdown-menu';
import { DOC_BLOCK_ICONS, DOC_BLOCK_LABELS, DOC_TEXT_BLOCKS, type DocBlockType } from './doc-slash-menu';
import { Icon } from './icon';
import { MenuSeparator } from './menu';
import { cx } from './shared/cx';
import { useControlled } from './shared/use-controlled';

/* How long "Link copied" shows in the menu. */
const COPIED_SHOWN = 1200;

export interface DocBlockHandleProps {
  /** The type of the block this handle is beside. Default `paragraph`. */
  blockType?: DocBlockType;
  /** The types the block can turn into. Default: every text block. A divider or a table cannot turn into anything. */
  blockTypes?: readonly DocBlockType[];
  /** Holds the handle visible; otherwise it shows when its row is hovered or it has focus. */
  visible?: boolean;
  /** Shows the plus before the grip. Default true. */
  showAdd?: boolean;
  /** Whether the menu is open. Pass it with onOpenChange to own it yourself. */
  open?: boolean;
  /** Whether the menu starts open, when uncontrolled. */
  defaultOpen?: boolean;
  /** Called when the menu opens or closes. */
  onOpenChange?: (open: boolean) => void;
  /** Called by the plus and by "Insert below". */
  onInsertBelow?: () => void;
  /** Called with the type picked under "Turn into". */
  onTurnInto?: (type: DocBlockType) => void;
  /** Called by "Duplicate". The row only shows when this is given. */
  onDuplicate?: () => void;
  /** Called by "Copy link". The row only shows when this is given; it then reads "Link copied" for a moment. */
  onCopyLink?: () => void;
  /** Called by "Move up" and by Alt with the up arrow on the grip. Leave it out on the first block. */
  onMoveUp?: () => void;
  /** Called by "Move down" and by Alt with the down arrow on the grip. Leave it out on the last block. */
  onMoveDown?: () => void;
  /** Called by "Delete". */
  onDelete?: () => void;
  /** Extra class names for the handle. */
  className?: string;
  /** Inline styles for the handle. Where it sits beside the block is the parent's. */
  style?: CSSProperties;
}

/** The grip beside a block in a document, with a plus before it. The grip opens the block's menu: turn into, insert
    below, duplicate, copy link, move and delete. The menu is Base's DropdownMenu. Agentbase also drags a block by this
    grip; here a block moves by the menu or by Alt with an arrow key. */
export function DocBlockHandle({ blockType = 'paragraph', blockTypes = DOC_TEXT_BLOCKS, visible, showAdd = true, open, defaultOpen, onOpenChange, onInsertBelow, onTurnInto, onDuplicate, onCopyLink, onMoveUp, onMoveDown, onDelete, className, style }: DocBlockHandleProps) {
  const [isOpen, setOpen] = useControlled(open, !!defaultOpen, onOpenChange);
  const [copied, setCopied] = useState(false);
  const timer = useRef<number | undefined>(undefined);

  useEffect(() => () => window.clearTimeout(timer.current), []);

  const copyLink = () => {
    onCopyLink?.();
    setCopied(true);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      setCopied(false);
      setOpen(false);
    }, COPIED_SHOWN);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (!event.altKey || (event.key !== 'ArrowUp' && event.key !== 'ArrowDown')) return;
    const move = event.key === 'ArrowUp' ? onMoveUp : onMoveDown;
    if (!move) return;
    event.preventDefault();
    move();
  };

  const turns = blockTypes.includes(blockType);

  return (
    <span className={cx('os-doc-handle', (visible || isOpen) && 'is-shown', className)} style={style}>
      {showAdd ? (
        <button type="button" className="os-doc-handle-btn os-doc-handle-add" aria-label="Insert below" title="Insert below" onClick={onInsertBelow}>
          <Icon name="add-01" size={16} />
        </button>
      ) : null}
      <DropdownMenu
        label="Block"
        width={208}
        open={isOpen}
        onOpenChange={setOpen}
        trigger={
          <button type="button" className="os-doc-handle-btn os-doc-handle-grip" aria-label="Block menu" aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown" onKeyDown={onKeyDown}>
            <Icon name="drag-drop-vertical" size={16} />
          </button>
        }
      >
        {turns ? (
          <DropdownSub label="Turn into" icon="refresh" width={200}>
            <DropdownRadioGroup label="Turn into" value={blockType} onChange={(next) => onTurnInto?.(next as DocBlockType)}>
              {blockTypes.map((type) => (
                <DropdownRadioItem key={type} value={type} icon={DOC_BLOCK_ICONS[type]} closeOnSelect>
                  {DOC_BLOCK_LABELS[type]}
                </DropdownRadioItem>
              ))}
            </DropdownRadioGroup>
          </DropdownSub>
        ) : (
          <DropdownItem icon="refresh" disabled>
            Turn into
          </DropdownItem>
        )}
        <DropdownItem icon="insert-row-down" onSelect={onInsertBelow}>
          Insert below
        </DropdownItem>
        {onDuplicate ? (
          <DropdownItem icon="copy-01" onSelect={onDuplicate}>
            Duplicate
          </DropdownItem>
        ) : null}
        {onCopyLink ? (
          <DropdownItem icon={copied ? 'tick-02' : 'link-01'} keepOpen onSelect={copyLink}>
            {copied ? 'Link copied' : 'Copy link'}
          </DropdownItem>
        ) : null}
        <MenuSeparator />
        <DropdownItem icon="arrow-up-02" shortcut="⌥↑" disabled={!onMoveUp} onSelect={onMoveUp}>
          Move up
        </DropdownItem>
        <DropdownItem icon="arrow-down-02" shortcut="⌥↓" disabled={!onMoveDown} onSelect={onMoveDown}>
          Move down
        </DropdownItem>
        <MenuSeparator />
        <DropdownItem icon="delete-02" danger onSelect={onDelete}>
          Delete
        </DropdownItem>
      </DropdownMenu>
      <span className="os-sr" role="status">
        {copied ? 'Link copied' : null}
      </span>
    </span>
  );
}
