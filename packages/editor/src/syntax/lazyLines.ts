import type { BlockContext, Line } from './markdownParserTypes';

/**
 * A line some enclosing quote or list item holds only lazily, as paragraph text it does not continue.
 * Lezer counts the blocks a line continues on the line itself, though its types leave the count out.
 */
export function isHeldLazily(context: BlockContext, line: Line): boolean {
  const { depth } = line as Line & { readonly depth?: number };
  return depth !== undefined && depth < context.depth;
}
