import { createElement, type CSSProperties } from 'react';
import type { IconSvgElement } from '@hugeicons/react';
import { Add01Icon, ArrowDown01Icon, ArrowLeft01Icon, ArrowLeft02Icon, ArrowRight01Icon, ArrowRight02Icon, ArrowUp02Icon, CheckListIcon, Copy01Icon, Delete02Icon, Download01Icon, DragDropVerticalIcon, File01Icon, Files01Icon, GridTableIcon, InformationCircleIcon, LeftToRightListBulletIcon, Link01Icon, Message01Icon, MinusSignIcon, MoreHorizontalIcon, PencilEdit02Icon, QuoteDownIcon, RefreshIcon, Share08Icon, SparklesIcon, Tick02Icon, ArrowDown02Icon, CommentAdd01Icon, Heading01Icon, Heading02Icon, Heading03Icon, InsertColumnLeftIcon, InsertColumnRightIcon, InsertRowDownIcon, InsertRowUpIcon, LeftToRightListNumberIcon, MoreVerticalIcon, SourceCodeIcon, TextBoldIcon, TextIcon, TextItalicIcon, TextStrikethroughIcon, TextUnderlineIcon, Home01Icon } from '@hugeicons/core-free-icons';
import { cx } from './shared/cx';

/* The glyphs Docs' parts name, by Hugeicons name. apps/docs/base.mjs picks them from Base's map. */
const ICONS = {
  'add-01': Add01Icon,
  'arrow-down-01': ArrowDown01Icon,
  'arrow-left-01': ArrowLeft01Icon,
  'arrow-left-02': ArrowLeft02Icon,
  'arrow-right-01': ArrowRight01Icon,
  'arrow-right-02': ArrowRight02Icon,
  'arrow-up-02': ArrowUp02Icon,
  'check-list': CheckListIcon,
  'copy-01': Copy01Icon,
  'delete-02': Delete02Icon,
  'download-01': Download01Icon,
  'drag-drop-vertical': DragDropVerticalIcon,
  'file-01': File01Icon,
  'files-01': Files01Icon,
  'grid-table': GridTableIcon,
  'information-circle': InformationCircleIcon,
  'left-to-right-list-bullet': LeftToRightListBulletIcon,
  'link-01': Link01Icon,
  'message-01': Message01Icon,
  'minus-sign': MinusSignIcon,
  'more-horizontal': MoreHorizontalIcon,
  'pencil-edit-02': PencilEdit02Icon,
  'quote-down': QuoteDownIcon,
  'refresh': RefreshIcon,
  'share-08': Share08Icon,
  'sparkles': SparklesIcon,
  'tick-02': Tick02Icon,
  'arrow-down-02': ArrowDown02Icon,
  'comment-add-01': CommentAdd01Icon,
  'heading-01': Heading01Icon,
  'heading-02': Heading02Icon,
  'heading-03': Heading03Icon,
  'insert-column-left': InsertColumnLeftIcon,
  'insert-column-right': InsertColumnRightIcon,
  'insert-row-down': InsertRowDownIcon,
  'insert-row-up': InsertRowUpIcon,
  'left-to-right-list-number': LeftToRightListNumberIcon,
  'more-vertical': MoreVerticalIcon,
  'source-code': SourceCodeIcon,
  'text-bold': TextBoldIcon,
  'text': TextIcon,
  'text-italic': TextItalicIcon,
  'text-strikethrough': TextStrikethroughIcon,
  'text-underline': TextUnderlineIcon,
  'home-01': Home01Icon,
} satisfies Record<string, IconSvgElement>;

/** A Hugeicons name in kebab case, such as 'pencil-edit-02'. */
export type IconName = keyof typeof ICONS;

/** Every name Icon can draw, in order. */
export const iconNames = Object.keys(ICONS) as IconName[];

export interface IconProps {
  /** Which glyph to draw. */
  name: IconName;
  /** Width and height in pixels. Default 16. */
  size?: number;
  /** Stroke width of the outline. Default 1.5, as drawn. */
  strokeWidth?: number;
  /** Fills the outline. Only for the star of a rating and the heart of a LikeButton. */
  filled?: boolean;
  /** Accessible name. Without one the icon is hidden from assistive technology. */
  label?: string;
  className?: string;
  style?: CSSProperties;
}

/** One glyph from the icon set, in the colour of the text beside it. */
export function Icon({ name, size = 16, strokeWidth, filled, label, className, style }: IconProps) {
  const nodes: IconSvgElement = ICONS[name] ?? [];
  return (
    <svg
      className={cx('os-icon', className)}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill={filled ? 'currentColor' : 'none'}
      role={label ? 'img' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      style={style}
    >
      {nodes.map(([tag, attrs], i) =>
        createElement(tag, { ...attrs, key: i, ...(strokeWidth != null && attrs.strokeWidth != null ? { strokeWidth } : null) }),
      )}
    </svg>
  );
}
