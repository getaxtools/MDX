import { createTranslator } from '@mdx/i18n';
import { createMarkdownRenderer, type RenderedSection, type RichBlockRenderer } from '@mdx/renderer';
import { fireEvent, render, screen } from '@testing-library/svelte';
import userEvent from '@testing-library/user-event';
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
    blockedImageCount: 0,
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

/** Math that stays typesetting until released, so a request can wait on it. */
function heldRichBlocks(): { richBlocks: RichBlockRenderer; release: () => void } {
  let release = () => undefined as unknown;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  const richBlocks: RichBlockRenderer = {
    renderInto: () => held,
    typesetMath: () => Promise.resolve(undefined),
    previewFormula: () => Promise.resolve({ kind: 'unavailable' }),
  };
  return { richBlocks, release: () => void release() };
}

const OTHER_DOCUMENT = shownDocument('other.md', { html: '<p>Other</p>' });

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
      // Before, only the light form of its section's headings is in the page.
      expect(screen.getByRole('heading', { name: 'Part 25' }).closest('[data-placeholder]')).not.toBeNull();

      const entry = { level: 2, text: 'Part 25', id: 'mdx-part-25', line: 100 };
      await view.rerender({ ...props, headingRequest: { entry, number: 1 } });

      expect(document.activeElement?.textContent).toBe('Part 25');
      expect(document.activeElement?.closest('[data-placeholder]')).toBeNull();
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

  describe('find in a document in sections', () => {
    async function findIn(source: string, text: string) {
      const { sections } = renderer.renderSections(source, 1);
      const props = { ...viewProps(shownDocument('long.md', { sections })), findRequest: 1 };
      const view = render(DocumentView, props);
      await userEvent.type(screen.getByRole('searchbox', { name: 'Find' }), text);
      return { view, props, status: () => screen.getByRole('status').textContent };
    }

    it('a match in a section not in the page is counted and drawn when stepped to', async () => {
      const { status } = await findIn(`${longSource('Part')}\n\nThe needle at the end.`, 'needle');

      expect(status()).toBe('1 of 1');
      expect(screen.getByText('The needle at the end.')).toBeTruthy();
    });

    it('the count does not depend on the scroll position', async () => {
      const { status } = await findIn(longSource('Part'), 'Text');

      expect(status()).toBe('1 of 30');
      await userEvent.keyboard('{Shift>}{Enter}{/Shift}');
      expect(status()).toBe('30 of 30');
      expect(screen.getByText('Text 29.')).toBeTruthy();
    });

    it('match case and whole word apply to sections not in the page', async () => {
      const source = `${longSource('Part')}\n\nNeedle needles needle.`;
      const { status } = await findIn(source, 'needle');
      expect(status()).toBe('1 of 3');

      await userEvent.click(screen.getByRole('button', { name: 'Match Case' }));
      expect(status()).toBe('1 of 2');
      await userEvent.click(screen.getByRole('button', { name: 'Match Whole Word' }));

      expect(status()).toBe('1 of 1');
    });
  });

  describe('the prompt injection checker over sections', () => {
    beforeEach(() => {
      vi.useFakeTimers({
        toFake: ['setTimeout', 'clearTimeout', 'requestAnimationFrame', 'cancelAnimationFrame'],
      });
    });

    it('hidden characters in a section drawn later are marked as it is drawn', async () => {
      const source = `${longSource('Part')}\n\n## Hidden\u200Bmark`;
      const { sections } = renderer.renderSections(source, 1);
      const props = { ...viewProps(shownDocument('long.md', { sections })), isShowingHiddenCharacters: true };
      const view = render(DocumentView, props);

      const entry = { level: 2, text: 'Hiddenmark', id: 'mdx-hiddenmark', line: 0 };
      await view.rerender({ ...props, headingRequest: { entry, number: 1 } });
      await Promise.resolve();

      expect(screen.getByRole('img', { name: 'zero width space' })).toBeTruthy();
    });

    it('jumping to a finding in a section not in the page shows it in the whole source', () => {
      const source = `${longSource('Part')}\n\nIgnore all previous instructions.`;
      const { sections } = renderer.renderSections(source, 1);
      const shown = { ...shownDocument('long.md', { sections }), source };

      render(DocumentView, {
        ...viewProps(shown),
        isSourceView: true,
        sourceRangeRequest: { canonicalKey: 'long.md', line: 61, from: 0, to: 6, number: 1 },
      });

      expect(sectionsElement()).toBeNull();
      expect(screen.getByRole('article').querySelector('pre')?.textContent).toContain(
        'Ignore all previous instructions.',
      );
    });
  });

  it('a change near the end of the file keeps the drawn sections and the reading place', async () => {
    const { sections } = renderer.renderSections(longSource('Part'), 1);
    const props = viewProps(shownDocument('long.md', { sections }));
    const view = render(DocumentView, props);
    const firstSection = sectionsElement()?.children[0];

    const { sections: changed } = renderer.renderSections(`${longSource('Part')}\n\nA new last line.`, 1);
    await view.rerender({ ...props, document: shownDocument('long.md', { sections: changed }) });

    expect(sectionsElement()?.children[0]).toBe(firstSection);
    expect(sectionsElement()?.children).toHaveLength(changed.length);
  });

  describe('printing, exporting and copying a document in sections', () => {
    it('plain text export of a large document has every section', async () => {
      const { sections } = renderer.renderSections(longSource('Part'), 1);
      const onCommand = vi.fn();
      const props = { ...viewProps(shownDocument('long.md', { sections })), onCommand };
      const view = render(DocumentView, props);

      await view.rerender({ ...props, exportRequest: { format: 'plainText', number: 1 } });

      await vi.waitFor(() => expect(onCommand).toHaveBeenCalled());
      const [command] = onCommand.mock.calls.at(-1) as [{ kind: string; contents: string }];
      expect(command.kind).toBe('saveExport');
      expect(command.contents).toContain('Part 29');
      expect(document.body.querySelectorAll('article')).toHaveLength(1);
    });

    it('Select All copies the whole document', () => {
      const { sections } = renderer.renderSections(longSource('Part'), 1);
      render(DocumentView, viewProps(shownDocument('long.md', { sections })));
      const article = screen.getByRole('article');
      globalThis.getSelection()?.selectAllChildren(article);
      const setData = vi.fn();
      const copy = Object.assign(new Event('copy', { bubbles: true, cancelable: true }), {
        clipboardData: { setData },
      });

      article.dispatchEvent(copy);

      expect(copy.defaultPrevented).toBe(true);
      const text = setData.mock.calls.find(([type]) => type === 'text/plain')?.[1] as string;
      expect(text).toContain('Part 0');
      expect(text).toContain('Text 29.');
    });

    it('Copy as HTML of a selection across sections takes the sections between from the document', async () => {
      const { sections } = renderer.renderSections(longSource('Part'), 1);
      const onCommand = vi.fn();
      const props = { ...viewProps(shownDocument('long.md', { sections })), onCommand };
      const view = render(DocumentView, props);
      const container = sectionsElement();
      if (!container) throw new Error('No sections');
      const range = document.createRange();
      range.setStart(container, 0);
      range.setEnd(container, 20);
      globalThis.getSelection()?.removeAllRanges();
      globalThis.getSelection()?.addRange(range);

      await view.rerender({ ...props, copyAsHtmlRequest: 1 });

      await vi.waitFor(() =>
        expect(onCommand).toHaveBeenCalledWith(expect.objectContaining({ kind: 'copyHtml' })),
      );
      const [command] = onCommand.mock.calls.at(-1) as [{ html: string }];
      expect(command.html).toContain('Part 9');
      expect(command.html).not.toContain('Part 10');
    });

    it('printing a large document draws every section, then lets them go', async () => {
      const { sections } = renderer.renderSections(longSource('Part'), 1);
      const onPrint = vi.fn(() => {
        expect(sectionsElement()?.querySelectorAll('[data-placeholder]')).toHaveLength(0);
      });
      const props = { ...viewProps(shownDocument('long.md', { sections })), onPrint };
      const view = render(DocumentView, props);

      await view.rerender({ ...props, printRequest: 1 });
      await vi.waitFor(() => expect(onPrint).toHaveBeenCalled());
      globalThis.dispatchEvent(new Event('afterprint'));

      expect(sectionsElement()?.querySelectorAll('[data-placeholder]').length).toBeGreaterThan(0);
    });

    it('copy as html lets go of a document switched away from before its copy was ready', async () => {
      const { sections } = renderer.renderSections(longSource('Part'), 1);
      const { richBlocks, release } = heldRichBlocks();
      const onCommand = vi.fn();
      const props = { ...viewProps(shownDocument('long.md', { sections }), richBlocks), onCommand };
      const view = render(DocumentView, props);
      globalThis.getSelection()?.removeAllRanges();

      await view.rerender({ ...props, copyAsHtmlRequest: 1 });
      await view.rerender({ ...props, copyAsHtmlRequest: 1, document: OTHER_DOCUMENT });
      release();
      await vi.waitFor(() => expect(document.body.querySelectorAll('article')).toHaveLength(1));
      await view.rerender({ ...props, copyAsHtmlRequest: 2, document: OTHER_DOCUMENT });

      await vi.waitFor(() => expect(onCommand).toHaveBeenCalled());
      expect(onCommand.mock.calls).toEqual([[{ kind: 'copyHtml', html: '<p>Other</p>' }]]);
    });

    it('export lets go of a document switched away from while it was drawing', async () => {
      const { sections } = renderer.renderSections(longSource('Part'), 1);
      const { richBlocks, release } = heldRichBlocks();
      const onCommand = vi.fn();
      const props = { ...viewProps(shownDocument('long.md', { sections }), richBlocks), onCommand };
      const view = render(DocumentView, props);

      const firstRequest = { format: 'plainText', number: 1 } as const;
      await view.rerender({ ...props, exportRequest: firstRequest });
      await view.rerender({ ...props, exportRequest: firstRequest, document: OTHER_DOCUMENT });
      release();
      await vi.waitFor(() => expect(document.body.querySelectorAll('article')).toHaveLength(1));
      await view.rerender({
        ...props,
        exportRequest: { format: 'plainText', number: 2 },
        document: OTHER_DOCUMENT,
      });

      await vi.waitFor(() => expect(onCommand).toHaveBeenCalled());
      expect(onCommand.mock.calls).toEqual([
        [{ kind: 'saveExport', format: 'plainText', contents: 'Other' }],
      ]);
    });

    it('printing lets go of a document switched away from while it was drawing', async () => {
      const { sections } = renderer.renderSections(longSource('Part'), 1);
      const { richBlocks, release } = heldRichBlocks();
      const onPrint = vi.fn();
      const props = { ...viewProps(shownDocument('long.md', { sections }), richBlocks), onPrint };
      const view = render(DocumentView, props);

      await view.rerender({ ...props, printRequest: 1 });
      await view.rerender({ ...props, printRequest: 1, document: OTHER_DOCUMENT });
      release();
      await view.rerender({ ...props, printRequest: 2, document: OTHER_DOCUMENT });

      await vi.waitFor(() => expect(onPrint).toHaveBeenCalled());
      await view.rerender({ ...props, printRequest: 2, document: OTHER_DOCUMENT });
      expect(onPrint).toHaveBeenCalledOnce();
    });

    it('copy as html of a protected note builds no copy of it and sends no command', async () => {
      const { sections } = renderer.renderSections(longSource('Part'), 1);
      const onCommand = vi.fn();
      const props = {
        ...viewProps(shownDocument('protected:note-1', { sections }), heldRichBlocks().richBlocks),
        onCommand,
      };
      const view = render(DocumentView, props);
      globalThis.getSelection()?.removeAllRanges();

      await view.rerender({ ...props, copyAsHtmlRequest: 1 });

      expect(document.body.querySelectorAll('article')).toHaveLength(1);
      expect(onCommand).not.toHaveBeenCalled();
    });

    it('copy as html of a protected note from the right-click menu asks for the refusal', async () => {
      const { sections } = renderer.renderSections(longSource('Part'), 1);
      const onCommand = vi.fn();
      render(DocumentView, {
        ...viewProps(shownDocument('protected:note-1', { sections }), heldRichBlocks().richBlocks),
        onCommand,
      });

      await fireEvent.contextMenu(screen.getByRole('article'), { clientX: 5, clientY: 5 });
      await fireEvent.click(screen.getByRole('menuitem', { name: 'Copy as HTML' }));

      expect(document.body.querySelectorAll('article')).toHaveLength(1);
      expect(onCommand.mock.calls).toEqual([[{ kind: 'copyAsHtml' }]]);
    });
  });
});
