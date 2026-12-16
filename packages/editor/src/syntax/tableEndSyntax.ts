import { isHeldLazily } from './lazyLines';
import type { BlockContext, LeafBlock, LeafBlockParser, Line, MarkdownConfig } from './markdownParserTypes';
import { startsBlockThatEndsQuote } from './quoteRegion';

const CODE_BLOCK_INDENT = 4;

/** Lezer's table parser, which holds the table's rows. */
type TableParser = LeafBlockParser & { rows?: unknown };

/**
 * Ends a table where the preview ends it: at a line its quotes or list items hold only lazily, at
 * any block that would end a quote, including a list that could not interrupt a paragraph, and at a
 * row indented as code.
 */
export const TABLE_END_SYNTAX: MarkdownConfig = {
  parseBlock: [
    { name: 'TableEnd', endLeaf: leavesTable },
    { name: 'TableRowIndent', leaf: endsTableAtRowIndentedAsCode, before: 'Table' },
  ],
};

function leavesTable(context: BlockContext, line: Line, leaf: LeafBlock): boolean {
  if (!isTable(leaf)) return false;
  return isHeldLazily(context, line) || startsBlockThatEndsQuote(line.text.slice(line.pos));
}

/**
 * Lezer asks no end check of a line indented as code, and calls this parser before its own on each
 * line. Finishing the table here leaves the line unread, so it starts a code block.
 */
function endsTableAtRowIndentedAsCode(_context: BlockContext, leaf: LeafBlock): LeafBlockParser {
  return {
    nextLine: (context, line) => {
      const tableParser = tableParserOf(leaf);
      if (!tableParser || !Array.isArray(tableParser.rows) || !isIndentedAsCode(line)) return false;
      return tableParser.finish(context, leaf);
    },
    finish: () => false,
  };
}

function isIndentedAsCode(line: Line): boolean {
  return line.indent >= line.baseIndent + CODE_BLOCK_INDENT;
}

/** Lezer keeps a table's rows on its own leaf parser, which holds an array once the delimiter row matched. */
function isTable(leaf: LeafBlock): boolean {
  return Array.isArray(tableParserOf(leaf)?.rows);
}

function tableParserOf(leaf: LeafBlock): TableParser | undefined {
  return (leaf.parsers as TableParser[]).find((parser) => 'rows' in parser);
}
