import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DECORATION_WAIT_LIMIT_MS, wholeDocumentCopy } from './wholeDocument';

function shownArticle(): HTMLElement {
  const article = document.createElement('article');
  article.className = 'document';
  article.setAttribute('lang', 'en');
  document.body.append(article);
  return article;
}

describe('wholeDocumentCopy', () => {
  afterEach(() => {
    document.body.replaceChildren();
  });

  it('builds the whole document off screen in the look of the shown article', async () => {
    const article = shownArticle();

    const copy = await wholeDocumentCopy({
      article,
      html: '<p>Whole</p>',
      decorate: () => Promise.resolve(),
    });

    expect(copy.element.isConnected).toBe(true);
    expect(copy.element.className).toBe('document');
    expect(copy.element.getAttribute('lang')).toBe('en');
    expect(copy.element.getAttribute('aria-hidden')).toBe('true');
    expect(copy.element.textContent).toBe('Whole');
    copy.remove();
    expect(document.body.querySelectorAll('article')).toHaveLength(1);
  });

  describe('with a decoration that is slow', () => {
    beforeEach(() => {
      vi.useFakeTimers();
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    it('a decoration that never settles ends after the wait limit with the document as it is', async () => {
      const article = shownArticle();
      const copying = wholeDocumentCopy({
        article,
        html: '<p>Plain</p>',
        decorate: () => new Promise(() => undefined),
      });
      const finished = vi.fn();
      void copying.then(finished);

      await vi.advanceTimersByTimeAsync(DECORATION_WAIT_LIMIT_MS - 1);
      expect(finished).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);

      const copy = await copying;
      expect(copy.element.textContent).toBe('Plain');
      copy.remove();
    });

    it('a decoration that settles after a long while still completes in full', async () => {
      const article = shownArticle();
      const copying = wholeDocumentCopy({
        article,
        html: '<p>Plain</p>',
        decorate: (element) =>
          new Promise((resolve) => {
            globalThis.setTimeout(() => {
              element.textContent = 'Coloured';
              resolve(undefined);
            }, DECORATION_WAIT_LIMIT_MS - 1);
          }),
      });

      await vi.advanceTimersByTimeAsync(DECORATION_WAIT_LIMIT_MS);

      const copy = await copying;
      expect(copy.element.textContent).toBe('Coloured');
      copy.remove();
    });

    it('a decoration that fails after the wait limit is not an unhandled failure', async () => {
      const article = shownArticle();
      let fail = () => undefined as unknown;
      const copying = wholeDocumentCopy({
        article,
        html: '<p>Plain</p>',
        decorate: () =>
          new Promise((_resolve, reject) => {
            fail = () => reject(new Error('late failure'));
          }),
      });
      await vi.advanceTimersByTimeAsync(DECORATION_WAIT_LIMIT_MS);
      const copy = await copying;

      fail();
      await vi.advanceTimersByTimeAsync(1);

      copy.remove();
    });
  });

  it('a copy whose decoration fails leaves the page', async () => {
    const article = shownArticle();

    const copying = wholeDocumentCopy({
      article,
      html: '<p>Whole</p>',
      decorate: () => Promise.reject(new Error('decoration failed')),
    });

    await expect(copying).rejects.toThrow('decoration failed');
    expect(document.body.querySelectorAll('article')).toHaveLength(1);
  });
});
