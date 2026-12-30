import { useEffect, useRef, useState, type ReactNode } from 'react';
import { commitFirst, composing, escapes } from 'alto-ui/keys';
import { Button } from './button';
import { DropdownCheckItem, DropdownItem, DropdownMenu, DropdownSub } from './dropdown-menu';
import { Icon, type IconName } from './icon';
import { IconButton } from './icon-button';
import { MenuLabel, MenuSeparator } from './menu';
import { cx } from './shared/cx';
import { DOC_UNTITLED, DocGlyph, type DocPageIcon } from './shared/doc-chrome';

/** A kind of block the bar can insert. */
export type DocInsertType = 'paragraph' | 'h1' | 'h2' | 'h3' | 'check' | 'bullet' | 'numbered' | 'quote' | 'table' | 'divider';

const INSERTS: { type: DocInsertType; label: string; icon: IconName }[] = [
  { type: 'paragraph', label: 'Text', icon: 'text' },
  { type: 'h1', label: 'Heading 1', icon: 'heading-01' },
  { type: 'h2', label: 'Heading 2', icon: 'heading-02' },
  { type: 'h3', label: 'Heading 3', icon: 'heading-03' },
  { type: 'check', label: 'To-do list', icon: 'check-list' },
  { type: 'bullet', label: 'Bulleted list', icon: 'left-to-right-list-bullet' },
  { type: 'numbered', label: 'Numbered list', icon: 'left-to-right-list-number' },
  { type: 'quote', label: 'Quote', icon: 'quote-down' },
  { type: 'table', label: 'Table', icon: 'grid-table' },
  { type: 'divider', label: 'Divider', icon: 'minus-sign' },
];

const QUICK: DocInsertType[] = ['paragraph', 'check', 'table'];

const BREADCRUMB_LIMIT = 2;

export interface DocTopBarProps {
  /** The open page's title; empty shows as "Untitled". */
  title: string;
  /** The open page's icon. Default: a plain page. */
  icon?: DocPageIcon;
  /** The pages the open one sits inside, outermost first. The last two are shown. */
  ancestors?: { id: string; title: string }[];
  /** Called with an ancestor's id when its crumb is pressed. */
  onSelectAncestor?: (id: string) => void;
  /** Called by the back button and by "All docs" in the page menu. Left out, neither is shown. */
  onHome?: () => void;
  /** Called with the new title when a rename is confirmed. Left out, the page menu has no Rename. */
  onRename?: (title: string, from: string) => void;
  /** Called by "Duplicate page". Left out, the row is not shown. */
  onDuplicate?: () => void;
  /** Called by "Download". Left out, the row is not shown. */
  onDownload?: () => void;
  /** The format Download gives, shown at the end of its row. Default "Markdown". */
  downloadFormat?: string;
  /** Called by "Delete". Left out, the row is not shown. */
  onDelete?: () => void;
  /** Stops Delete, for the only page left. */
  deleteDisabled?: boolean;
  /** A note at the end of the Delete row: "and 2 subpages", "The only page". */
  deleteNote?: string;
  /** Whether comments float beside the page. Pass it with onCommentsVisibleChange to show the row. */
  commentsVisible?: boolean;
  /** Called when "Show floating comments" is switched. */
  onCommentsVisibleChange?: (visible: boolean) => void;
  /** The rows of the page menu's Pages submenu, usually a DocPagesMenuItems. */
  pagesMenu?: ReactNode;
  /** False while the page cannot be edited, as when the assistant is writing: inserting, duplicating and downloading are off. Default true. */
  editable?: boolean;
  /** Called with the kind of block to insert. Left out, the insert pill is not shown. */
  onInsert?: (type: DocInsertType) => void;
  /** The saved state, as a few quiet words: "Saved", "Saving". */
  status?: ReactNode;
  /** How many comment threads are open on the page. */
  openComments?: number;
  /** Whether the comments panel is open. */
  commentsOpen?: boolean;
  /** Called when the comments button is pressed. Left out, the button is not shown. */
  onCommentsOpenChange?: (open: boolean) => void;
  /** Whether the outline is open. */
  outlineOpen?: boolean;
  /** Called when the outline button is pressed. Left out, the button is not shown. */
  onOutlineOpenChange?: (open: boolean) => void;
  /** Called by Share. Left out, the button is not shown. */
  onShare?: () => void;
  /** More pills at the end of the bar, such as a panel toggle. */
  end?: ReactNode;
  /** Extra class names for the bar. Where it sits over the page is yours. */
  className?: string;
}

function RenameField({ title, icon, onDone }: { title: string; icon?: DocPageIcon; onDone: (next?: string, from?: string) => void }) {
  /* As the field opened: the title may be another by the time it is left. */
  const [from] = useState(title);
  const [draft, setDraft] = useState(title);
  const field = useRef<HTMLInputElement>(null);
  const settled = useRef(false);

  // The menu hands focus back to its trigger as it closes, so the field takes it a frame later.
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      field.current?.focus();
      field.current?.select();
    });
    return () => cancelAnimationFrame(frame);
  }, []);

  const finish = (save: boolean) => {
    if (settled.current) return;
    settled.current = true;
    if (save && draft !== from) onDone(draft.trim(), from);
    else onDone();
  };

  return (
    <span className="os-doc-top-rename">
      <DocGlyph icon={icon} />
      <input
        ref={field}
        className="os-doc-top-rename-input"
        value={draft}
        placeholder={DOC_UNTITLED}
        aria-label="Page title"
        spellCheck={false}
        autoComplete="off"
        onChange={(event) => setDraft(event.target.value)}
        onBlur={() => finish(true)}
        onKeyDown={(event) => {
          if (composing(event)) return;
          if (event.key === 'Enter') {
            if (commitFirst(event)) return;
            event.preventDefault();
            finish(true);
          } else if (escapes(event)) {
            event.preventDefault();
            event.stopPropagation();
            finish(false);
          }
        }}
      />
    </span>
  );
}

/** The pills over the top of a page in the document editor: back, the page with its menu, insert, then the saved state,
    comments, outline and share. Each part shows only when its callback is given. */
export function DocTopBar({
  title,
  icon,
  ancestors = [],
  onSelectAncestor,
  onHome,
  onRename,
  onDuplicate,
  onDownload,
  downloadFormat = 'Markdown',
  onDelete,
  deleteDisabled,
  deleteNote,
  commentsVisible,
  onCommentsVisibleChange,
  pagesMenu,
  editable = true,
  onInsert,
  status,
  openComments = 0,
  commentsOpen = false,
  onCommentsOpenChange,
  outlineOpen = false,
  onOutlineOpenChange,
  onShare,
  end,
  className,
}: DocTopBarProps) {
  const [renaming, setRenaming] = useState(false);
  const shownTitle = title || DOC_UNTITLED;
  const crumbs = ancestors.slice(-BREADCRUMB_LIMIT);
  const hasActions = onRename || onDuplicate || onDownload;
  const hasNav = onCommentsVisibleChange || pagesMenu != null || onHome;

  return (
    <div className={cx('os-doc-top', className)}>
      <div className="os-doc-top-side os-doc-top-start">
        {onHome ? (
          <div className="os-doc-top-pill">
            <IconButton icon="arrow-left-01" label="All docs" title="All docs" onClick={onHome} />
          </div>
        ) : null}
        <div className="os-doc-top-pill os-doc-top-page">
          {crumbs.length > 0 ? (
            <nav className="os-doc-top-crumbs" aria-label="Parent pages">
              {crumbs.length < ancestors.length ? (
                <>
                  <span className="os-doc-top-more" aria-hidden>
                    …
                  </span>
                  <span className="os-doc-top-slash" aria-hidden>
                    /
                  </span>
                </>
              ) : null}
              {crumbs.map((crumb) => (
                <span key={crumb.id} className="os-doc-top-crumb">
                  <button type="button" className="os-doc-top-btn os-doc-top-crumb-btn" onClick={() => onSelectAncestor?.(crumb.id)}>
                    <span className="os-doc-top-text">{crumb.title || DOC_UNTITLED}</span>
                  </button>
                  <span className="os-doc-top-slash" aria-hidden>
                    /
                  </span>
                </span>
              ))}
            </nav>
          ) : null}
          {renaming ? (
            <RenameField
              title={title}
              icon={icon}
              onDone={(next, from) => {
                setRenaming(false);
                if (next !== undefined && from !== undefined) onRename?.(next, from);
              }}
            />
          ) : (
            <DropdownMenu
              label="Page"
              width={232}
              trigger={
                <button type="button" className="os-doc-top-btn os-doc-top-title" aria-label={`${shownTitle}, page menu`}>
                  <DocGlyph icon={icon} />
                  <span className={cx('os-doc-top-text', !title && 'is-untitled')}>{shownTitle}</span>
                  <Icon name="arrow-down-01" size={14} className="os-doc-top-chevron" />
                </button>
              }
            >
              {onRename ? (
                <DropdownItem icon="pencil-edit-02" onSelect={() => setRenaming(true)}>
                  Rename
                </DropdownItem>
              ) : null}
              {onDuplicate ? (
                <DropdownItem icon="copy-01" disabled={!editable} onSelect={onDuplicate}>
                  Duplicate page
                </DropdownItem>
              ) : null}
              {onDownload ? (
                <DropdownItem icon="download-01" disabled={!editable} trailing={downloadFormat} onSelect={onDownload}>
                  Download
                </DropdownItem>
              ) : null}
              {hasActions && hasNav ? <MenuSeparator /> : null}
              {onCommentsVisibleChange ? (
                <DropdownCheckItem value="comments" icon="message-01" checked={!!commentsVisible} onChange={onCommentsVisibleChange}>
                  Show floating comments
                </DropdownCheckItem>
              ) : null}
              {pagesMenu != null ? (
                <DropdownSub icon="files-01" label="Pages" width={232}>
                  {pagesMenu}
                </DropdownSub>
              ) : null}
              {onHome ? (
                <DropdownItem icon="home-01" onSelect={onHome}>
                  All docs
                </DropdownItem>
              ) : null}
              {onDelete && (hasActions || hasNav) ? <MenuSeparator /> : null}
              {onDelete ? (
                <DropdownItem icon="delete-02" danger disabled={deleteDisabled} trailing={deleteNote} onSelect={onDelete}>
                  Delete
                </DropdownItem>
              ) : null}
            </DropdownMenu>
          )}
        </div>
        {onInsert ? (
          <div className="os-doc-top-pill os-doc-top-insert" role="group" aria-label="Insert">
            {INSERTS.filter((item) => QUICK.includes(item.type)).map((item) => (
              <IconButton
                key={item.type}
                className="os-doc-top-quick"
                icon={item.icon}
                label={item.label}
                title={item.label}
                disabled={!editable}
                // Keeps the caret in the page, so the block lands where it was.
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => onInsert(item.type)}
              />
            ))}
            <DropdownMenu label="Insert" width={200} trigger={<IconButton icon="add-01" label="Insert" title="Insert" disabled={!editable} />}>
              <MenuLabel>Insert</MenuLabel>
              {INSERTS.map((item) => (
                <DropdownItem key={item.type} icon={item.icon} onSelect={() => onInsert(item.type)}>
                  {item.label}
                </DropdownItem>
              ))}
            </DropdownMenu>
          </div>
        ) : null}
      </div>
      <div className="os-doc-top-side os-doc-top-end">
        {status != null ? (
          <span className="os-doc-top-status" role="status">
            {status}
          </span>
        ) : null}
        {onCommentsOpenChange || onOutlineOpenChange ? (
          <div className="os-doc-top-pill">
            {onCommentsOpenChange ? (
              openComments > 0 ? (
                <button
                  type="button"
                  className="os-doc-top-btn os-doc-top-count"
                  aria-label={`Comments, ${openComments} open`}
                  title="Comments"
                  aria-expanded={commentsOpen}
                  onClick={() => onCommentsOpenChange(!commentsOpen)}
                >
                  <Icon name="message-01" size={16} />
                  <span aria-hidden>{openComments}</span>
                </button>
              ) : (
                <IconButton
                  className="os-doc-top-toggle"
                  icon="message-01"
                  label="Comments"
                  title="Comments"
                  aria-expanded={commentsOpen}
                  onClick={() => onCommentsOpenChange(!commentsOpen)}
                />
              )
            ) : null}
            {onOutlineOpenChange ? (
              <IconButton
                className="os-doc-top-toggle"
                icon="left-to-right-list-bullet"
                label="Outline"
                title="Outline"
                aria-expanded={outlineOpen}
                onClick={() => onOutlineOpenChange(!outlineOpen)}
              />
            ) : null}
          </div>
        ) : null}
        {onShare ? (
          <div className="os-doc-top-pill">
            <Button variant="ghost" size="sm" icon="share-08" onClick={onShare}>
              Share
            </Button>
          </div>
        ) : null}
        {end}
      </div>
    </div>
  );
}
