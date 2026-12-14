import { createTranslator } from '@mdx/i18n';
import { createMarkdownRenderer, type RichBlockRenderer } from '@mdx/renderer';
import { fireEvent, render, screen } from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RenderedActiveDocument } from '../viewer/ViewerController';
import DocumentView from './DocumentView.svelte';

const renderer = createMarkdownRenderer({ window });
const SCREEN_HEIGHT_PX = 800;

/** Drawing of formulas that stays unfinished until the test finishes it. */
function heldDrawing() {
  let release = () => undefined as unknown;
  const done = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { done, finish: () => void release() };
}

function richBlocksHeldBy(drawing: () => Promise<void>): RichBlockRenderer {
  return {
    renderInto: drawing,
    typesetMath: () => Promise.resolve(undefined),
    previewFormula: () => Promise.resolve({ kind: 'unavailable' }),
  };
}

const pendingWorkDone = () => new Promise((resolve) => globalThis.setTimeout(resolve));

function longDocument(name = 'Part'): RenderedActiveDocument {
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

  it('asked to print twice while the document is being drawn, it prints once', async () => {
    const drawing = heldDrawing();
    const onPrint = vi.fn();
    const { view, props } = showLongDocument(
      onPrint,
      richBlocksHeldBy(() => drawing.done),
    );
    await view.rerender({ ...props, printRequest: 1 });
    await view.rerender({ ...props, printRequest: 2 });

    drawing.finish();
    await pendingWorkDone();

    expect(onPrint).toHaveBeenCalledOnce();
  });

  it('input keeps every section while a newer print request is still being drawn', async () => {
    const first = heldDrawing();
    const second = heldDrawing();
    let drawing = first.done;
    const onPrint = vi.fn();
    const { view, props } = showLongDocument(
      onPrint,
      richBlocksHeldBy(() => drawing),
    );
    await view.rerender({ ...props, printRequest: 1 });
    drawing = second.done;
    await view.rerender({ ...props, document: longDocument('Changed'), printRequest: 2 });
    first.finish();
    await pendingWorkDone();

    await fireEvent.keyDown(document.body, { key: 'ArrowDown' });

    expect(placeholderCount()).toBe(0);
    second.finish();
    await vi.waitFor(() => expect(onPrint).toHaveBeenCalledOnce());
  });

  it('input while the document is still being drawn for printing keeps every section', async () => {
    const drawing = heldDrawing();
    let placeholdersWhenPrinted: number | undefined;
    const onPrint = vi.fn(() => {
      placeholdersWhenPrinted = placeholderCount();
    });
    const { view, props } = showLongDocument(
      onPrint,
      richBlocksHeldBy(() => drawing.done),
    );
    await view.rerender({ ...props, printRequest: 1 });

    await fireEvent.keyDown(document.body, { key: 'ArrowDown' });
    drawing.finish();

    await vi.waitFor(() => expect(onPrint).toHaveBeenCalled());
    expect(placeholdersWhenPrinted).toBe(0);
  });
});
