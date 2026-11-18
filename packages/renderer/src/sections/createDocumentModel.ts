import type { RenderedSection } from './createSectionedDocument';

/**
 * What features that read the whole document need from its sections, whether or not a section is
 * in the page: its plain text and the ids that links and the outline lead to.
 */
export interface DocumentModel {
  readonly sections: readonly RenderedSection[];
  /** The section's text as the page shows it, taken once from its sanitized HTML. */
  textOf(sectionIndex: number): string;
  /** The ids in the section's sanitized HTML, which anchors, headings and footnotes link to. */
  anchorsOf(sectionIndex: number): readonly string[];
  /** The section that holds an id; headings and footnotes are found without sanitizing a section. */
  sectionOfAnchor(id: string): number | undefined;
}

interface SectionContent {
  readonly text: string;
  readonly anchors: readonly string[];
}

export function createDocumentModel(sections: readonly RenderedSection[], document: Document): DocumentModel {
  const contents = new Map<number, SectionContent>();
  const knownAnchors = new Map<string, number>();
  sections.forEach((section, index) => {
    for (const id of [...section.headingIds, ...section.footnoteIds])
      if (!knownAnchors.has(id)) knownAnchors.set(id, index);
  });

  const contentOf = (index: number): SectionContent => {
    let content = contents.get(index);
    if (!content) {
      const template = document.createElement('template');
      template.innerHTML = sections[index]?.html() ?? '';
      const anchors = [...template.content.querySelectorAll('[id]')].map((element) => element.id);
      content = { text: template.content.textContent, anchors };
      contents.set(index, content);
    }
    return content;
  };

  return {
    sections,
    textOf: (index) => contentOf(index).text,
    anchorsOf: (index) => contentOf(index).anchors,
    sectionOfAnchor(id) {
      const known = knownAnchors.get(id);
      if (known !== undefined) return known;
      const index = sections.findIndex((_, sectionIndex) => contentOf(sectionIndex).anchors.includes(id));
      return index === -1 ? undefined : index;
    },
  };
}
