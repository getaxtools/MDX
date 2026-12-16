/** A section of the generated document: every block kind the preview draws, with its own numbers. */
function sectionOf(number: number): string {
  const n = String(number);
  return [
    `## Section ${n}`,
    '',
    `This paragraph has **bold**, *italic*, \`code\`, a footnote[^note${n}] and a [link](#section-${String(Math.max(1, number - 1))}) in it, with enough words to wrap across the line like real writing does.`,
    '',
    `### Details of section ${n}`,
    '',
    '- First point with $x^2 + y^2$ inline math',
    '- Second point',
    '  - A nested point',
    '',
    '1. Ordered first',
    '2. Ordered second',
    '',
    '- [ ] An open task',
    '- [x] A done task',
    '',
    '| Name | Value |',
    '| ---- | ----- |',
    `| Row ${n} | ${String(number * 3)} |`,
    '',
    '```ts',
    `const value${n} = compute(${n});`,
    '```',
    '',
    '$$',
    `\\sum_{i=1}^{${n}} i`,
    '$$',
    '',
    '> [!NOTE]',
    `> A callout in section ${n}.`,
    '',
    '<details><summary>More</summary>Hidden text.</details>',
    '',
    '> A quote that closes the section.',
    '',
    '---',
    '',
  ].join('\n');
}

/**
 * A realistic document of about the size asked for, never more: sections of prose, headings, lists,
 * tasks, a table, code, math, a callout, HTML and a rule, with footnotes defined at the end.
 */
export function largeDocument(bytes: number): string {
  const sections: string[] = [];
  const notes: string[] = [];
  let size = 0;
  for (let number = 1; ; number += 1) {
    const section = sectionOf(number);
    const note = `[^note${String(number)}]: The note of section ${String(number)}.`;
    const added = Buffer.byteLength(section) + Buffer.byteLength(note) + 2;
    if (size + added > bytes) break;
    sections.push(section);
    notes.push(note);
    size += added;
  }
  return `${sections.join('\n')}\n${notes.join('\n')}\n`;
}
