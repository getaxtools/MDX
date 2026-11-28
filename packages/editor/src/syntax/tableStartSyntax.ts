import { isHeldLazily } from './lazyLines';
import type { BlockContext, LeafBlock, Line, MarkdownConfig } from './markdownParserTypes';

/**
 * Starts a table only where the preview starts one: its delimiter row must continue every quote and
 * list item that holds the header row, or the two lines stay paragraph text.
 */
export const TABLE_START_SYNTAX: MarkdownConfig = {
  parseBlock: [{ name: 'TableStart', endLeaf: keepsLazyDelimiterRowAsText }],
};

/**
 * Lezer asks every end check before its leaf parsers read the line, so the table parser can be told
 * here that the paragraph is no table. The check itself never ends the leaf.
 */
function keepsLazyDelimiterRowAsText(context: BlockContext, line: Line, leaf: LeafBlock): boolean {
  if (isHeldLazily(context, line)) markNoTable(leaf);
  return false;
}

/**
 * Lezer's table parser holds null rows until it reads the line under the header, and false rows once
 * that line is no delimiter row. Kept in the leaf, it also stops a later line from starting a table.
 */
function markNoTable(leaf: LeafBlock): void {
  for (const parser of leaf.parsers as { rows?: unknown }[]) {
    if (parser.rows === null) parser.rows = false;
  }
}
