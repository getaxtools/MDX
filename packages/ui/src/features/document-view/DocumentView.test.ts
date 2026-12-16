import type { ReadingWidth, Typography } from '@mdx/core';
import type { RichBlockRenderer } from '@mdx/renderer';
import { createTranslator } from '@mdx/i18n';
import { fireEvent, render, screen } from '@testing-library/svelte';
import { describe, expect, it, vi } from 'vitest';
import type { SourceRangeRequest } from '../viewer/ViewerController';
import DocumentView from './DocumentView.svelte';

interface ViewOptions {
  readonly zoomPercent?: number;
  readonly readingWidth?: ReadingWidth;
  readonly typography?: Typography;
  readonly onScroll?: (scrollRatio: number) => void;
  readonly isSourceView?: boolean;
  readonly richBlocks?: RichBlockRenderer;
  readonly copyAsHtmlRequest?: number;
  readonly sourceRangeRequest?: SourceRangeRequest;
  readonly onPrint?: () => void;
  readonly onMoveWithWheel?: (event: WheelEvent) => boolean;
  readonly canonicalKey?: string;
  readonly frontMatter?: string;
}

function renderDocument(
  html: string | undefined,
  {
    zoomPercent = 100,
    readingWidth = 'medium',
    typography = 'github',
    onScroll = () => undefined,
    isSourceView = false,
    richBlocks,
    copyAsHtmlRequest,
    sourceRangeRequest,
    onPrint = () => undefined,
    onMoveWithWheel,
    canonicalKey = 'a.md',
    frontMatter,
  }: ViewOptions = {},
) {
  const onOpenLink = vi.fn();
  const onCommand = vi.fn();
  const view = render(DocumentView, {
    document: documentOf(html, { canonicalKey, frontMatter }),
    copyAsHtmlRequest,
    zoomPercent,
    readingWidth,
    typography,
    translator: createTranslator(),
    onOpenLink,
    onScroll,
    isSourceView,
    onCommand,
    richBlocks,
    sourceRangeRequest,
    onPrint,
    ...(onMoveWithWheel ? { onMoveWithWheel } : {}),
  });
  return { onOpenLink, onCommand, rerender: view.rerender };
}

interface DocumentDetails {
  readonly canonicalKey: string;
  readonly frontMatter: string | undefined;
}

function documentOf(html: string | undefined, { canonicalKey, frontMatter }: DocumentDetails) {
  if (html === undefined) return undefined;
  return {
    ...(frontMatter === undefined ? {} : { frontMatter }),
    canonicalKey,
    displayPath: 'a.md',
    fileName: 'a.md',
    isUntitled: false,
    html,
    outline: [],
    statistics: { words: 0, characters: 0, readingMinutes: 0 },
    encoding: 'utf-8',
    lineEnding: 'lf' as const,
    scrollRatio: 0.5,
    blockedImageCount: 0,
    source: '# Source',
  };
}

describe('DocumentView', () => {
  it('invites the user to open a document when none is open', () => {
    renderDocument(undefined);

    expect(screen.getByText(/Open a Markdown document to get started/)).toBeTruthy();
  });

  it('says where a remote image was left out', () => {
    renderDocument('<p><img alt="Poster" data-mdx-blocked-src="https://example.com/poster.jpg"></p>');

    expect(screen.getByText('Remote image not loaded: https://example.com/poster.jpg')).toBeTruthy();
  });

  it('shows the rendered document in a labelled article', () => {
    renderDocument('<h1 id="mdx-guide">Guide</h1>');

    expect(screen.getByRole('article', { name: 'a.md' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Guide' })).toBeTruthy();
  });

  it('never lets a link navigate the app window away', async () => {
    const { onOpenLink } = renderDocument('<a href="https://example.com" data-mdx-link="external">site</a>');

    const wasNotPrevented = await fireEvent.click(screen.getByRole('link', { name: 'site' }));

    expect(wasNotPrevented).toBe(false);
    expect(onOpenLink).toHaveBeenCalledWith({ kind: 'external', href: 'https://example.com' });
  });

  it('refuses to drag a picture or text out of a protected note, so none of it lands in a file', async () => {
    renderDocument('<p>Account 1234 <img alt="scan" src="blob:picture-1"></p>', {
      canonicalKey: `protected:e:\\journal|${'a'.repeat(32)}`,
    });

    const wasPictureDragged = await fireEvent.dragStart(screen.getByRole('img', { name: 'scan' }));
    const wasTextDragged = await fireEvent.dragStart(screen.getByText(/Account 1234/));

    expect(wasPictureDragged).toBe(false);
    expect(wasTextDragged).toBe(false);
  });

  it("refuses to drag a protected note's property values out", async () => {
    renderDocument('<p>Body</p>', {
      canonicalKey: `protected:e:\\journal|${'a'.repeat(32)}`,
      frontMatter: 'account: 1234-5678',
    });

    const wasDragged = await fireEvent.dragStart(screen.getByText('1234-5678'));

    expect(wasDragged).toBe(false);
  });

  it('lets a picture be dragged out of a document that is not protected', async () => {
    renderDocument('<p><img alt="diagram" src="diagram.png"></p>');

    const wasDragged = await fireEvent.dragStart(screen.getByRole('img', { name: 'diagram' }));

    expect(wasDragged).toBe(true);
  });

  it('scrolls to a heading for in-document links', async () => {
    const { onOpenLink } = renderDocument(
      '<a href="#mdx-usage" data-mdx-link="anchor">usage</a><h2 id="mdx-usage">Usage</h2>',
    );
    const scrollIntoView = vi.fn();
    screen.getByRole('heading', { name: 'Usage' }).scrollIntoView = scrollIntoView;

    await fireEvent.click(screen.getByRole('link', { name: 'usage' }));

    expect(scrollIntoView).toHaveBeenCalledOnce();
    expect(onOpenLink).not.toHaveBeenCalled();
  });

  it('scrolls to a heading for GitHub-style links written without the anchor prefix', async () => {
    renderDocument('<a href="#install" data-mdx-link="anchor">install</a><h2 id="mdx-install">Install</h2>');
    const scrollIntoView = vi.fn();
    screen.getByRole('heading', { name: 'Install' }).scrollIntoView = scrollIntoView;

    await fireEvent.click(screen.getByRole('link', { name: 'install' }));

    expect(scrollIntoView).toHaveBeenCalledOnce();
  });

  it('goes to a heading chosen in the outline, but not to one asked for before it was shown', async () => {
    const entry = { level: 2, text: 'Install', id: 'mdx-install', line: 4 };
    const { rerender } = renderDocument('<h2 id="mdx-install">Install</h2>');
    const scrollIntoView = vi.fn();
    screen.getByRole('heading', { name: 'Install' }).scrollIntoView = scrollIntoView;

    await rerender({ headingRequest: { entry, number: 1 } });

    expect(scrollIntoView).toHaveBeenCalledOnce();
    expect(document.activeElement?.textContent).toBe('Install');
  });

  it('shows the heading a link from another note points to, once that note is shown', async () => {
    const { rerender } = renderDocument('<h2 id="mdx-next-steps">Next Steps</h2>');
    const scrollIntoView = vi.fn();
    screen.getByRole('heading', { name: 'Next Steps' }).scrollIntoView = scrollIntoView;

    await rerender({ linkedHeadingRequest: { canonicalKey: 'other.md', fragment: 'next-steps', number: 1 } });
    expect(scrollIntoView).not.toHaveBeenCalled();
    await rerender({ linkedHeadingRequest: { canonicalKey: 'a.md', fragment: 'next-steps', number: 2 } });

    expect(scrollIntoView).toHaveBeenCalledOnce();
  });

  it('a link to a note that does not exist yet can be reached and chosen from the keyboard', async () => {
    const { onOpenLink } = renderDocument(
      '<p><span class="wiki-link wiki-link-unresolved" title="Budget">Budget<span class="visually-hidden"> (no note yet)</span></span></p>',
    );

    const link = screen.getByRole('link', { name: /^Budget\s*\(no note yet\)$/ });
    link.focus();
    await fireEvent.keyDown(link, { key: 'Enter' });
    await fireEvent.click(link);

    expect(link.tabIndex).toBe(0);
    expect(onOpenLink).toHaveBeenCalledTimes(2);
    expect(onOpenLink).toHaveBeenCalledWith({ kind: 'unresolvedNote', href: 'Budget' });
  });

  it('ignores clicks outside links', async () => {
    const { onOpenLink } = renderDocument('<p>plain text</p>');

    await fireEvent.click(screen.getByText('plain text'));

    expect(onOpenLink).not.toHaveBeenCalled();
  });

  it('reports links to other documents', async () => {
    const { onOpenLink } = renderDocument('<a href="next%20steps.md" data-mdx-link="document">next</a>');

    await fireEvent.click(screen.getByRole('link', { name: 'next' }));

    expect(onOpenLink).toHaveBeenCalledWith({ kind: 'document', href: 'next%20steps.md' });
  });

  it('opens a document at the place it was last read', () => {
    vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockReturnValue(1100);
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(100);

    renderDocument('<p>Long text</p>');

    expect(screen.getByRole('main').scrollTop).toBe(500);
    vi.restoreAllMocks();
  });

  it('reports how far the document is scrolled once scrolling settles', async () => {
    vi.useFakeTimers();
    vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockReturnValue(1100);
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(100);
    const onScroll = vi.fn();
    renderDocument('<p>Long text</p>', { onScroll });
    const area = screen.getByRole('main');

    area.scrollTop = 250;
    await fireEvent.scroll(area);
    vi.runAllTimers();

    expect(onScroll).toHaveBeenCalledWith(0.25);
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('shows the Markdown source instead of the rendered document in source view', () => {
    renderDocument('<h1>Rendered</h1>', { isSourceView: true });

    const article = screen.getByRole('article', { name: 'a.md' });

    expect(article.textContent).toContain('# Source');
    expect(screen.queryByRole('heading', { name: 'Rendered' })).toBeNull();
  });

  it('scales the document to the zoom level', () => {
    renderDocument('<p>Text</p>', { zoomPercent: 150 });

    expect(screen.getByRole('article', { name: 'a.md' }).style.zoom).toBe('1.5');
  });

  it('lets the document use the full width when asked', () => {
    renderDocument('<p>Text</p>', { readingWidth: 'full' });

    expect(screen.getByRole('main').style.getPropertyValue('--reading-measure')).toBe('none');
  });

  it('styles the document with the chosen typography preset', () => {
    renderDocument('<p>Text</p>', { typography: 'academic' });

    expect(screen.getByRole('article', { name: 'a.md' }).dataset.typography).toBe('academic');
  });

  it('offers Select All from the right-click menu and keeps Copy disabled without a selection', async () => {
    renderDocument('<p>First</p><p>Second</p>');
    const article = screen.getByRole('article', { name: 'a.md' });

    await fireEvent.contextMenu(article, { clientX: 5, clientY: 5 });
    expect(screen.getByRole('menuitem', { name: 'Copy' }).hasAttribute('disabled')).toBe(true);
    await fireEvent.click(screen.getByRole('menuitem', { name: 'Select All' }));

    expect(globalThis.getSelection()?.toString()).toContain('Second');
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('copies the selection from the document the menu was opened on, even after another one is shown', async () => {
    const writeClipboardText = vi.fn(() => Promise.resolve());
    const shownDocument = (canonicalKey: string, html: string) => ({
      canonicalKey,
      displayPath: canonicalKey,
      fileName: canonicalKey,
      isUntitled: false,
      html,
      outline: [],
      statistics: { words: 0, characters: 0, readingMinutes: 0 },
      encoding: 'utf-8',
      lineEnding: 'lf' as const,
      scrollRatio: 0,
      blockedImageCount: 0,
      source: html,
    });
    const props = {
      zoomPercent: 100,
      readingWidth: 'medium' as const,
      typography: 'github' as const,
      translator: createTranslator(),
      onOpenLink: vi.fn(),
      onScroll: vi.fn(),
      onCommand: vi.fn(),
      writeClipboardText,
    };
    const { rerender } = render(DocumentView, {
      ...props,
      document: shownDocument('bank.md', '<p>PIN 4821</p>'),
    });
    const article = screen.getByRole('article', { name: 'bank.md' });
    globalThis.getSelection()?.selectAllChildren(article);
    await fireEvent.contextMenu(article, { clientX: 5, clientY: 5 });

    await rerender({ ...props, document: shownDocument('readme.md', '<p>Chapter one</p>') });
    await fireEvent.click(screen.getByRole('menuitem', { name: 'Copy' }));

    expect(writeClipboardText).toHaveBeenCalledWith(
      'PIN 4821',
      expect.objectContaining({ canonicalKey: 'bank.md' }),
    );
  });

  it('copies the document as HTML from the right-click menu', async () => {
    const { onCommand } = renderDocument('<h1 data-source-line="0">Guide</h1>');

    await fireEvent.contextMenu(screen.getByRole('article', { name: 'a.md' }), { clientX: 5, clientY: 5 });
    await fireEvent.click(screen.getByRole('menuitem', { name: 'Copy as HTML' }));

    expect(onCommand).toHaveBeenCalledWith({ kind: 'copyHtml', html: '<h1>Guide</h1>' });
  });

  it('copies as HTML for each new request, but not for the one it was shown with', async () => {
    const { onCommand, rerender } = renderDocument('<p>Text</p>', { copyAsHtmlRequest: 3 });
    expect(onCommand).not.toHaveBeenCalled();

    await rerender({ copyAsHtmlRequest: 4 });

    expect(onCommand).toHaveBeenCalledExactlyOnceWith({ kind: 'copyHtml', html: '<p>Text</p>' });
  });

  it('exports the document as a standalone page or as plain text when asked', async () => {
    const { onCommand, rerender } = renderDocument('<h1>Guide</h1>');

    await rerender({ exportRequest: { format: 'html', number: 1 } });
    await vi.waitFor(() => expect(onCommand).toHaveBeenCalledOnce());
    await rerender({ exportRequest: { format: 'plainText', number: 2 } });
    await vi.waitFor(() => expect(onCommand).toHaveBeenCalledTimes(2));

    const [[htmlExport], [textExport]] = onCommand.mock.calls as [
      [{ contents: string }],
      [{ contents: string }],
    ];
    expect(htmlExport.contents).toMatch(/^<!doctype html>/);
    expect(htmlExport.contents).toContain('<article class="rendered-document" data-typography="github">');
    expect(htmlExport.contents).toContain('<h1>Guide</h1>');
    expect(textExport).toEqual({ kind: 'saveExport', format: 'plainText', contents: 'Guide' });
  });

  it('runs viewer actions such as Show Source from the right-click menu', async () => {
    const { onCommand } = renderDocument('<p>Text</p>');

    await fireEvent.contextMenu(screen.getByRole('article', { name: 'a.md' }), { clientX: 5, clientY: 5 });
    await fireEvent.click(screen.getByRole('menuitem', { name: 'Show Source' }));

    expect(onCommand).toHaveBeenCalledWith({ kind: 'toggleSourceView' });
  });

  it('zooms with Ctrl and the mouse wheel, and scrolls normally without Ctrl', async () => {
    const { onCommand } = renderDocument('<p>Text</p>');
    const area = screen.getByRole('main');

    await fireEvent.wheel(area, { deltaY: -100, ctrlKey: true });
    await fireEvent.wheel(area, { deltaY: 100, ctrlKey: true });
    await fireEvent.wheel(area, { deltaY: 100 });

    expect(onCommand.mock.calls).toEqual([[{ kind: 'zoomIn' }], [{ kind: 'zoomOut' }]]);
  });

  it('lets Ctrl and the wheel move between files instead of zooming when the arc takes it', async () => {
    const onMoveWithWheel = vi.fn(() => true);
    const { onCommand } = renderDocument('<p>Text</p>', { onMoveWithWheel });

    const isScrolling = await fireEvent.wheel(screen.getByRole('main'), { deltaY: 100, ctrlKey: true });

    expect(onMoveWithWheel).toHaveBeenCalledOnce();
    expect(onCommand).not.toHaveBeenCalled();
    expect(isScrolling).toBe(false);
  });

  it('zooms when the arc does not take the wheel', async () => {
    const { onCommand } = renderDocument('<p>Text</p>', { onMoveWithWheel: () => false });

    await fireEvent.wheel(screen.getByRole('main'), { deltaY: -100, ctrlKey: true });

    expect(onCommand).toHaveBeenCalledWith({ kind: 'zoomIn' });
  });

  it('typesets the math in the rendered document', async () => {
    const renderInto = vi.fn<RichBlockRenderer['renderInto']>(() => Promise.resolve());

    renderDocument('<p><span class="mdx-math-inline">x</span></p>', {
      richBlocks: {
        renderInto,
        typesetMath: () => Promise.resolve(undefined),
        previewFormula: () => Promise.resolve({ kind: 'unavailable' }),
      },
    });

    await vi.waitFor(() => expect(renderInto).toHaveBeenCalled());
    expect(renderInto.mock.calls[0]?.[0].getAttribute('aria-label')).toBe('a.md');
  });

  it('prepares the math, remote images and note links of a short document that replaces another', async () => {
    const renderInto = vi.fn<RichBlockRenderer['renderInto']>(() => Promise.resolve());
    const { rerender } = renderDocument('<p>First</p>', {
      richBlocks: {
        renderInto,
        typesetMath: () => Promise.resolve(undefined),
        previewFormula: () => Promise.resolve({ kind: 'unavailable' }),
      },
    });
    await vi.waitFor(() => expect(renderInto).toHaveBeenCalledOnce());

    await rerender({
      document: documentOf(
        '<p><span class="mdx-math-inline">x</span></p>' +
          '<p><img alt="Poster" data-mdx-blocked-src="https://example.com/poster.jpg"></p>' +
          '<p><span class="wiki-link wiki-link-unresolved" title="Budget">Budget<span class="visually-hidden"> (no note yet)</span></span></p>',
        { canonicalKey: 'a.md', frontMatter: undefined },
      ),
    });

    await vi.waitFor(() => expect(renderInto).toHaveBeenCalledTimes(2));
    expect(screen.getByText('Remote image not loaded: https://example.com/poster.jpg')).toBeTruthy();
    expect(screen.getByRole('link', { name: /^Budget\s*\(no note yet\)$/ }).tabIndex).toBe(0);
  });

  it('leaves math as source in source view', () => {
    const renderInto = vi.fn(() => Promise.resolve());

    renderDocument('<p>x</p>', {
      richBlocks: {
        renderInto,
        typesetMath: () => Promise.resolve(undefined),
        previewFormula: () => Promise.resolve({ kind: 'unavailable' }),
      },
      isSourceView: true,
    });

    expect(renderInto).not.toHaveBeenCalled();
  });

  it('outlines a range asked for in the source view, such as a finding', () => {
    const highlights = new Map<string, { readonly ranges: Range[] }>();
    vi.stubGlobal('CSS', { highlights });
    vi.stubGlobal(
      'Highlight',
      class {
        readonly ranges: Range[];
        constructor(...ranges: Range[]) {
          this.ranges = ranges;
        }
      },
    );

    renderDocument('<h1>Source</h1>', {
      isSourceView: true,
      sourceRangeRequest: { canonicalKey: 'a.md', from: 2, to: 8, line: 0, number: 1 },
    });

    expect(highlights.get('mdx-source-range')?.ranges[0]?.toString()).toBe('Source');
    vi.unstubAllGlobals();
  });

  it('prints only once the math has been typeset', async () => {
    const typesetting: { finish?: () => void } = {};
    const renderInto = vi.fn<RichBlockRenderer['renderInto']>(
      () =>
        new Promise<void>((resolve) => {
          typesetting.finish = resolve;
        }),
    );
    const onPrint = vi.fn();
    const { rerender } = renderDocument('<p><span class="mdx-math-inline">x</span></p>', {
      richBlocks: {
        renderInto,
        typesetMath: () => Promise.resolve(undefined),
        previewFormula: () => Promise.resolve({ kind: 'unavailable' }),
      },
      onPrint,
    });
    await vi.waitFor(() => expect(renderInto).toHaveBeenCalled());

    await rerender({ printRequest: 1 });
    await new Promise((resolve) => setTimeout(resolve, 0));
    const wasPrintedEarly = onPrint.mock.calls.length > 0;
    typesetting.finish?.();

    await vi.waitFor(() => expect(onPrint).toHaveBeenCalledOnce());
    expect(wasPrintedEarly).toBe(false);
  });

  it('prints after a few seconds even when the typesetting never finishes', async () => {
    const renderInto = vi.fn<RichBlockRenderer['renderInto']>(() => new Promise<void>(() => undefined));
    const onPrint = vi.fn();
    const { rerender } = renderDocument('<p><span class="mdx-math-inline">x</span></p>', {
      richBlocks: {
        renderInto,
        typesetMath: () => Promise.resolve(undefined),
        previewFormula: () => Promise.resolve({ kind: 'unavailable' }),
      },
      onPrint,
    });
    await vi.waitFor(() => expect(renderInto).toHaveBeenCalled());
    vi.useFakeTimers();
    try {
      await rerender({ printRequest: 1 });
      await vi.advanceTimersByTimeAsync(4_000);
      const wasPrintedEarly = onPrint.mock.calls.length > 0;

      await vi.advanceTimersByTimeAsync(1_500);

      expect(wasPrintedEarly).toBe(false);
      expect(onPrint).toHaveBeenCalledOnce();
    } finally {
      vi.useRealTimers();
    }
  });
});
