import { createTranslator } from '@mdx/i18n';
import { createMarkdownRenderer, type RenderedSection, type RichBlockRenderer } from '@mdx/renderer';
import { fireEvent, render, screen } from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RenderedActiveDocument } from '../viewer/ViewerController';
import DocumentView from './DocumentView.svelte';

const renderer = createMarkdownRenderer({ window });
const SCREEN_HEIGHT_PX = 800;

function longSource(name: string, parts = 30): string {
  return Array.from(
    { length: parts },
    (_, index) => `## ${name} ${String(index)}\n\nText ${String(index)}.`,
  ).join('\n\n');
}

function shownDocument(
  fileName: string,
  content: { readonly html: string } | { readonly sections: readonly RenderedSection[] },
): RenderedActiveDocument {
  return {
    canonicalKey: fileName,
    displayPath: fileName,
    fileName,
    isUntitled: false,
    html: 'html' in content ? content.html : '',
    ...('sections' in content ? { sections: content.sections } : {}),
    outline: [],
    statistics: { words: 0, characters: 0, readingMinutes: 0 },
    encoding: 'utf-8',
    lineEnding: 'lf',
    scrollRatio: 0,
    source: fileName,
  };
}

function viewProps(document: RenderedActiveDocument, richBlocks?: RichBlockRenderer) {
  return {
    document,
    zoomPercent: 100,
    readingWidth: 'medium' as const,
    translator: createTranslator(),
    onOpenLink: vi.fn(),
    ...(richBlocks ? { richBlocks } : {}),
  };
}

function sectionsElement(): HTMLElement | null {
  return screen.getByRole('article').querySelector('.document-sections');
}

describe('DocumentView with a long document', () => {
  beforeEach(() => {
    // The test DOM does not scroll; revealing a heading is seen by where the focus goes.
    HTMLElement.prototype.scrollIntoView = vi.fn();
    // Nor does it lay out: every element is given the height of a screen, so one section fills it.
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(SCREEN_HEIGHT_PX);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('a small document is drawn whole', () => {
    render(DocumentView, viewProps(shownDocument('small.md', { html: '<h2 id="mdx-a">A</h2><p>Text.</p>' })));

    expect(sectionsElement()).toBeNull();
    expect(screen.getByRole('article').innerHTML).toContain('<h2 id="mdx-a">A</h2><p>Text.</p>');
  });

  it('copies code from a drawn section through the clipboard of the document it belongs to', async () => {
    const writeClipboardText = vi.fn(() => Promise.resolve());
    const { sections } = renderer.renderSections('```\nPIN 4821\n```\n\n' + longSource('Part'), 1);
    render(DocumentView, {
      ...viewProps(shownDocument('bank.md', { sections })),
      writeClipboardText,
    });

    screen.getAllByRole('button', { name: 'Copy code' })[0]?.click();

    await vi.waitFor(() =>
      expect(writeClipboardText).toHaveBeenCalledWith(
        'PIN 4821\n',
        expect.objectContaining({ canonicalKey: 'bank.md' }),
      ),
    );
  });

  it('shows a long document in sections, the first drawn and the rest as placeholders', () => {
    const { sections } = renderer.renderSections(longSource('Part'), 1);

    render(DocumentView, viewProps(shownDocument('long.md', { sections })));

    const parts = [...(sectionsElement()?.children ?? [])];
    expect(parts).toHaveLength(sections.length);
    expect(parts[0]?.textContent).toContain('Part 0');
    expect(parts.at(-1)?.getAttribute('aria-hidden')).toBe('true');
  });

  it('typesets formulas and colours code in each section as it is drawn', () => {
    const { sections } = renderer.renderSections(longSource('Part'), 1);
    const renderInto = vi.fn(() => Promise.resolve());

    render(
      DocumentView,
      viewProps(shownDocument('long.md', { sections }), { renderInto } as unknown as RichBlockRenderer),
    );

    const [firstSection] = sectionsElement()?.children ?? [];
    expect(renderInto).toHaveBeenCalledWith(firstSection, expect.anything());
  });

  it('opening another document stops the drawing', async () => {
    vi.useFakeTimers();
    const { sections } = renderer.renderSections(longSource('First'), 1);
    const drawnFirst = sections.map((section) => vi.spyOn(section, 'html'));
    const view = render(DocumentView, viewProps(shownDocument('first.md', { sections })));
    const callsWhenSwitched = () => drawnFirst.reduce((count, spy) => count + spy.mock.calls.length, 0);

    const { sections: second } = renderer.renderSections(longSource('Second'), 1);
    await view.rerender(viewProps(shownDocument('second.md', { sections: second })));
    const callsAfterSwitch = callsWhenSwitched();
    await vi.runAllTimersAsync();

    expect(callsWhenSwitched()).toBe(callsAfterSwitch);
    expect(sectionsElement()?.textContent).toContain('Second 0');
    expect(sectionsElement()?.textContent).not.toContain('First');
  });

  describe('navigation over sections', () => {
    // The test DOM does not scroll to a revealed heading, so the next update would take it out of the page again.
    beforeEach(() => {
      vi.useFakeTimers({
        toFake: ['setTimeout', 'clearTimeout', 'requestAnimationFrame', 'cancelAnimationFrame'],
      });
    });

    it('choosing a heading that is not in the page draws it and goes to it', async () => {
      const { sections } = renderer.renderSections(longSource('Part'), 1);
      const props = viewProps(shownDocument('long.md', { sections }));
      const view = render(DocumentView, props);
      expect(screen.queryByRole('heading', { name: 'Part 25' })).toBeNull();

      const entry = { level: 2, text: 'Part 25', id: 'mdx-part-25', line: 100 };
      await view.rerender({ ...props, headingRequest: { entry, number: 1 } });

      expect(document.activeElement?.textContent).toBe('Part 25');
    });

    it('a link to a heading near the end goes to it', async () => {
      const source = `[To the end](#part-29)\n\n${longSource('Part')}`;
      const { sections } = renderer.renderSections(source, 1);
      render(DocumentView, viewProps(shownDocument('long.md', { sections })));

      await fireEvent.click(screen.getByRole('link', { name: 'To the end' }));

      expect(document.activeElement?.textContent).toBe('Part 29');
    });

    it('from a reference to a note at the end and back', async () => {
      const source = `A claim.[^1]\n\n${longSource('Part')}\n\n[^1]: The source of the claim.`;
      const { sections } = renderer.renderSections(source, 1);
      render(DocumentView, viewProps(shownDocument('long.md', { sections })));

      await fireEvent.click(screen.getByRole('link', { name: '[1]' }));
      expect(document.activeElement?.id).toBe('mdx-fn1');
      const backLink = document.activeElement?.querySelector('a.footnote-backref');
      if (!backLink) throw new Error('No back link');
      await fireEvent.click(backLink);

      expect(document.activeElement?.id).toBe('mdx-fnref1');
    });
  });
});
