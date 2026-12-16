import { Window as HappyDomWindow } from 'happy-dom';
import { describe, expect, it } from 'vitest';
import {
  createHtmlSanitizer,
  UnsafeSanitizerEnvironmentError,
  type BrowserWindow,
} from './createHtmlSanitizer';

describe('createHtmlSanitizer', () => {
  it('removes scripts and event handlers', () => {
    const sanitize = createHtmlSanitizer(window);

    expect(sanitize('<p onclick="x()">hi</p><script>x()</script>')).toBe('<p>hi</p>');
  });

  it('refuses to work in a DOM environment that lets dangerous markup through', () => {
    expect(() => createHtmlSanitizer(new HappyDomWindow() as unknown as BrowserWindow)).toThrow(
      UnsafeSanitizerEnvironmentError,
    );
  });

  it('keeps prefixed ids and removes other ids and all names', () => {
    const sanitize = createHtmlSanitizer(window);

    expect(sanitize('<h2 id="mdx-usage">Usage</h2><p id="intro">a</p><img name="forms" alt="b">')).toBe(
      '<h2 id="mdx-usage">Usage</h2><p>a</p><img alt="b">',
    );
  });

  it('callout output passes the sanitizer unchanged', () => {
    const sanitize = createHtmlSanitizer(window);
    const foldableCallout =
      '<details class="markdown-alert markdown-alert-note" open=""><summary class="markdown-alert-title">' +
      'Can I export?</summary><p>Yes.</p></details>';

    expect(sanitize(foldableCallout)).toBe(foldableCallout);
  });

  it('leaves anchors without href and images without src untouched', () => {
    const sanitize = createHtmlSanitizer(window);

    expect(sanitize('<a>plain</a><img alt="placeholder">')).toBe('<a>plain</a><img alt="placeholder">');
  });

  it('removes links with schemes it does not recognize', () => {
    const sanitize = createHtmlSanitizer(window);

    expect(sanitize('<a href="ftp://example.com/a.md">a</a>')).toBe('<a>a</a>');
  });

  it('drops relative images that point at a scheme', () => {
    const sanitize = createHtmlSanitizer(window);

    expect(sanitize('<img src="cid:image001" alt="a">', () => 'asset://resolved')).toBe('<img alt="a">');
  });

  it('holds back a remote image and keeps its address for the note beside it', () => {
    const sanitize = createHtmlSanitizer(window);

    expect(sanitize('<img src="https://example.com/a.png" alt="a">')).toBe(
      '<img alt="a" data-mdx-blocked-src="https://example.com/a.png">',
    );
  });

  it('passes a remote image to the resolver once the document is allowed to load images', () => {
    const sanitize = createHtmlSanitizer(window);

    expect(
      sanitize('<img src="https://example.com/a.png" alt="a">', () => 'mdx-image://served', {
        loadRemoteImages: true,
      }),
    ).toBe('<img alt="a" src="mdx-image://served">');
  });

  it('still resolves a relative image when the document is allowed to load images', () => {
    const sanitize = createHtmlSanitizer(window);

    expect(
      sanitize('<img src="pictures/a.png" alt="a">', () => 'mdx-image://served', {
        loadRemoteImages: true,
      }),
    ).toBe('<img alt="a" src="mdx-image://served">');
  });

  // An img is held back and counted; these fetch on their own and no note could stand beside them.
  it('removes every element that would fetch a remote resource without the reader asking', () => {
    const sanitize = createHtmlSanitizer(window);

    expect(sanitize('<svg><image href="https://example.com/a.png"></image></svg>')).toBe('');
    expect(sanitize('<svg><image xlink:href="https://example.com/a.png"></image></svg>')).toBe('');
    expect(sanitize('<video><source src="https://example.com/a.mp4"></video>')).toBe('');
    expect(sanitize('<audio src="https://example.com/a.mp3"></audio>')).toBe('');
    expect(sanitize('<track src="https://example.com/a.vtt">')).toBe('');
    expect(sanitize('<picture><source srcset="https://example.com/a.png"></picture>')).toBe('');
  });

  // Otherwise a document could claim images were held back that never existed, or hide that it has any.
  it('ignores a blocked marker written by the document itself', () => {
    const sanitize = createHtmlSanitizer(window);

    expect(sanitize('<img data-mdx-blocked-src="https://example.com/a.png" alt="a">')).toBe('<img alt="a">');
  });

  it('keeps source line markers only when asked to and only as plain numbers', () => {
    const sanitize = createHtmlSanitizer(window);
    const html = '<p data-mdx-source-line="4">a</p><p data-mdx-source-line="x()">b</p>';

    expect(sanitize(html, undefined, { keepSourceLines: true })).toBe(
      '<p data-mdx-source-line="4">a</p><p>b</p>',
    );
    expect(sanitize(html)).toBe('<p>a</p><p>b</p>');
  });

  it('gives no html for markup that puts a frameset in place of the body', () => {
    const sanitize = createHtmlSanitizer(window);

    expect(sanitize('<frameset><frame src="a.html"></frameset><p>text</p>')).toBe('');
  });
});
