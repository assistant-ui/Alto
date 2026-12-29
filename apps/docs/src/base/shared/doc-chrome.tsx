import { Icon, type IconName } from '../icon';
import { cx } from './cx';

/** A page's icon: a glyph, and the colour it wears if it is not the ink. */
export interface DocPageIcon {
  /** The glyph, by Hugeicons name. */
  name: IconName;
  /** Any CSS colour. Left out, the icon takes the colour of the text beside it. */
  color?: string;
}

/** What the editor's chrome needs to know of a page. */
export interface DocPageRef {
  /** Identifies the page. */
  id: string;
  /** The page's title; empty shows as "Untitled". */
  title: string;
  /** The page's icon. Default: a plain page. */
  icon?: DocPageIcon;
  /** The page this one sits inside, or null at the top. */
  parentId?: string | null;
}

/** One block of a page, as a preview draws it. */
export interface DocBlock {
  /** What the block is. */
  type: 'paragraph' | 'h1' | 'h2' | 'h3' | 'check' | 'bullet' | 'numbered' | 'quote' | 'divider' | 'table';
  /** The block's text. `**bold**`, `*italic*` and `` `code` `` are drawn as such. */
  text?: string;
  /** Whether a `check` block is ticked. */
  checked?: boolean;
  /** The cells of a `table` block, row by row; the first row is its head. */
  rows?: string[][];
}

/** What a page without a title is called. */
export const DOC_UNTITLED = 'Untitled';

/** A page's icon at `size`, or the plain page glyph when it has none. */
export function DocGlyph({ icon, size = 16, className }: { icon?: DocPageIcon; size?: number; className?: string }) {
  return <Icon name={icon?.name ?? 'file-01'} size={size} className={cx('os-doc-glyph', className)} style={icon?.color ? { color: icon.color } : undefined} />;
}

/** The pages in reading order, each with how deep it sits: a page, then the pages inside it. */
export function docPageTree<T extends DocPageRef>(pages: readonly T[]): { page: T; depth: number }[] {
  const ids = new Set(pages.map((page) => page.id));
  const out: { page: T; depth: number }[] = [];
  const walk = (parentId: string | null, depth: number) => {
    for (const page of pages) {
      const parent = page.parentId != null && ids.has(page.parentId) ? page.parentId : null;
      if (parent !== parentId) continue;
      out.push({ page, depth });
      if (depth < 32) walk(page.id, depth + 1);
    }
  };
  walk(null, 0);
  return out;
}

/** How many pages sit inside page `id`, at any depth. */
export function docSubpageCount(pages: readonly DocPageRef[], id: string): number {
  let count = 0;
  const walk = (parentId: string, depth: number) => {
    for (const page of pages) {
      if (page.parentId !== parentId) continue;
      count += 1;
      if (depth < 32) walk(page.id, depth + 1);
    }
  };
  walk(id, 0);
  return count;
}
