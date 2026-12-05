import { createTranslator } from '@mdx/i18n';
import { createMarkdownRenderer, type RichBlockRenderer } from '@mdx/renderer';
import { fireEvent, render, screen } from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RenderedActiveDocument } from '../viewer/ViewerController';
import DocumentView from './DocumentView.svelte';

const renderer = createMarkdownRenderer({ window });
const SCREEN_HEIGHT_PX = 800;

function longDocument(): RenderedActiveDocument {
  const source = Array.from({ length: 30 }, (_, index) => `## Part ${String(index)}`).join('\n\n');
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
    source,
  };
}

const placeholderCount = () => screen.getByRole('article').querySelectorAll('[data-placeholder]').length;

function showLongDocument(onPrint: () => void, richBlocks?: RichBlockRenderer) {
  const props = {
    document: longDocument(),
    zoomPercent: 100,
    readingWidth: 'medium' as const,
    translator: createTranslator(),
    onOpenLink: vi.fn(),
    onPrint,
    ...(richBlocks ? { richBlocks } : {}),
  };
  return { view: render(DocumentView, props), props };
}

describe('DocumentView printing a long document', () => {
  beforeEach(() => {
    // The test DOM does not lay out: every element is given the height of a screen.
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(SCREEN_HEIGHT_PX);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it.each([
    ['a key', () => fireEvent.keyDown(document.body, { key: 'ArrowDown' })],
    ['the pointer', () => fireEvent.pointerDown(document.body)],
    ['the wheel', () => fireEvent.wheel(document.body)],
  ])('a print that never starts lets the sections go at the next input from %s', async (_, input) => {
    const onPrint = vi.fn();
    const { view, props } = showLongDocument(onPrint);
    await view.rerender({ ...props, printRequest: 1 });
    await vi.waitFor(() => expect(onPrint).toHaveBeenCalled());
    // A print that reads the page after the call returns still finds all of it.
    expect(placeholderCount()).toBe(0);

    await input();

    expect(placeholderCount()).toBeGreaterThan(0);
  });

  it('input while the document is still being drawn for printing keeps every section', async () => {
    let release = () => undefined as unknown;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    let placeholdersWhenPrinted: number | undefined;
    const onPrint = vi.fn(() => {
      placeholdersWhenPrinted = placeholderCount();
    });
    const { view, props } = showLongDocument(onPrint, {
      renderInto: () => held,
      typesetMath: () => Promise.resolve(undefined),
      previewFormula: () => Promise.resolve({ kind: 'unavailable' }),
    });
    await view.rerender({ ...props, printRequest: 1 });

    await fireEvent.keyDown(document.body, { key: 'ArrowDown' });
    release();

    await vi.waitFor(() => expect(onPrint).toHaveBeenCalled());
    expect(placeholdersWhenPrinted).toBe(0);
  });
});
