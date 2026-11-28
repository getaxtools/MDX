import { afterEach, describe, expect, it } from 'vitest';
import { wholeDocumentCopy } from './wholeDocument';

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
