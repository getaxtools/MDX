import type { BlockContext, LeafBlock, Line, MarkdownConfig } from './markdownParserTypes';
import { startsBlockThatEndsQuote } from './quoteRegion';

/**
 * Ends a table where the preview ends it: at a line its quotes or list items hold only lazily, and at
 * any block that would end a quote, including a list that could not interrupt a paragraph.
 */
export const TABLE_END_SYNTAX: MarkdownConfig = {
  parseBlock: [{ name: 'TableEnd', endLeaf: leavesTable }],
};

function leavesTable(context: BlockContext, line: Line, leaf: LeafBlock): boolean {
  if (!isTable(leaf)) return false;
  return isHeldLazily(context, line) || startsBlockThatEndsQuote(line.text.slice(line.pos));
}

/** Lezer keeps a table's rows on its own leaf parser, which holds an array once the delimiter row matched. */
function isTable(leaf: LeafBlock): boolean {
  return leaf.parsers.some((parser) => Array.isArray((parser as { rows?: unknown }).rows));
}

/** Lezer counts the blocks a line continues on the line itself, though its types leave the count out. */
function isHeldLazily(context: BlockContext, line: Line): boolean {
  const { depth } = line as Line & { readonly depth?: number };
  return depth !== undefined && depth < context.depth;
}
