import { createTranslator } from '@mdx/i18n';
import { createMarkdownRenderer, type RichBlockRenderer } from '@mdx/renderer';
import { render } from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RenderedActiveDocument } from '../viewer/ViewerController';
import DocumentView from './DocumentView.svelte';
import { DECORATION_WAIT_LIMIT_MS } from './sections/wholeDocument';

const renderer = createMarkdownRenderer({ window });

function longDocument(name: string): RenderedActiveDocument {
  const source = Array.from({ length: 30 }, (_, index) => `## ${name} ${String(index)}`).join('\n\n');
  return {
    canonicalKey: 'long.md',
    displayPath: 'long.md',
    fileName: 'long.md',
    isUntitled: false,
    html: '',
    sections: renderer.renderSections(source, 1).sections,
    outline: [],
    statistics: { words: 0, characters: 0, readingMinutes: 0 },
    encoding: 'utf-8',
    lineEnding: 'lf',
    scrollRatio: 0,
    blockedImageCount: 0,
    source,
  };
}

/** Formulas that stay typesetting until released, so a copy of the whole document stays in the making. */
function showDocumentSlowToCopy() {
  let release = () => undefined as unknown;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  const richBlocks: RichBlockRenderer = {
    renderInto: () => held,
    typesetMath: () => Promise.resolve(undefined),
    previewFormula: () => Promise.resolve({ kind: 'unavailable' }),
  };
  const onCommand = vi.fn();
  const props = {
    document: longDocument('Part'),
    zoomPercent: 100,
    readingWidth: 'medium' as const,
    translator: createTranslator(),
    onOpenLink: vi.fn(),
    onCommand,
    richBlocks,
  };
  return { view: render(DocumentView, props), props, onCommand, release: () => void release() };
}

const copiesInThePage = () => document.body.querySelectorAll('article[aria-hidden="true"]').length;
const pendingWorkStarted = () => new Promise((resolve) => globalThis.setTimeout(resolve));

describe('DocumentView asked again for a copy of a long document', () => {
  beforeEach(() => {
    globalThis.getSelection()?.removeAllRanges();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('copy as html repeated while the copy is being built builds no second one', async () => {
    const { view, props, onCommand, release } = showDocumentSlowToCopy();

    for (const copyAsHtmlRequest of [1, 2, 3]) await view.rerender({ ...props, copyAsHtmlRequest });
    const copiesBuilt = copiesInThePage();
    release();

    await vi.waitFor(() => expect(copiesInThePage()).toBe(0));
    expect(copiesBuilt).toBe(1);
    expect(onCommand).toHaveBeenCalledOnce();
  });

  it('copies again once the copy before is done', async () => {
    const { view, props, onCommand, release } = showDocumentSlowToCopy();
    await view.rerender({ ...props, copyAsHtmlRequest: 1 });
    release();
    await vi.waitFor(() => expect(onCommand).toHaveBeenCalledOnce());

    await view.rerender({ ...props, copyAsHtmlRequest: 2 });

    await vi.waitFor(() => expect(onCommand).toHaveBeenCalledTimes(2));
  });

  it('a document changed since the copy began is copied anew', async () => {
    const { view, props, onCommand, release } = showDocumentSlowToCopy();
    await view.rerender({ ...props, copyAsHtmlRequest: 1 });

    await view.rerender({ ...props, copyAsHtmlRequest: 2, document: longDocument('Changed') });
    release();

    await vi.waitFor(() => expect(onCommand).toHaveBeenCalledTimes(2));
    expect(onCommand.mock.calls.at(-1)).toEqual([
      expect.objectContaining({ html: expect.stringContaining('Changed 29') as string }),
    ]);
  });

  it('an export repeated while it is being built builds no second copy', async () => {
    const { view, props, onCommand, release } = showDocumentSlowToCopy();

    for (const number of [1, 2, 3]) {
      await view.rerender({ ...props, exportRequest: { format: 'html', number } });
      await pendingWorkStarted();
    }
    const copiesBuilt = copiesInThePage();
    release();

    await vi.waitFor(() => expect(copiesInThePage()).toBe(0));
    expect(copiesBuilt).toBe(1);
    expect(onCommand).toHaveBeenCalledOnce();
  });

  it('a copy held by a formula that never settles ends and the next copy goes ahead', async () => {
    vi.useFakeTimers();
    try {
      const { view, props, onCommand } = showDocumentSlowToCopy();
      await view.rerender({ ...props, copyAsHtmlRequest: 1 });

      await vi.advanceTimersByTimeAsync(DECORATION_WAIT_LIMIT_MS);
      expect(onCommand).toHaveBeenCalledOnce();
      expect(copiesInThePage()).toBe(0);

      await view.rerender({ ...props, copyAsHtmlRequest: 2 });
      await vi.advanceTimersByTimeAsync(DECORATION_WAIT_LIMIT_MS);
      expect(onCommand).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('an export in another format is not taken for a repeat', async () => {
    const { view, props, onCommand, release } = showDocumentSlowToCopy();

    await view.rerender({ ...props, exportRequest: { format: 'html', number: 1 } });
    await pendingWorkStarted();
    await view.rerender({ ...props, exportRequest: { format: 'plainText', number: 2 } });
    await pendingWorkStarted();
    release();

    await vi.waitFor(() => expect(onCommand).toHaveBeenCalledTimes(2));
  });
});
