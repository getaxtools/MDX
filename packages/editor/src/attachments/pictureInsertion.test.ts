import { EditorState } from '@codemirror/state';
import { describe, expect, it } from 'vitest';
import { nearestLineStart, pictureLinksAt, remotePictureMarkdown } from './pictureInsertion';

const parse = (html: string) => new DOMParser().parseFromString(html, 'text/html');

describe('picture insertion', () => {
  it('drop position maps to the nearest line start', () => {
    const state = EditorState.create({ doc: 'First paragraph\nSecond' });

    expect(nearestLineStart(state, 2)).toBe(0);
    expect(nearestLineStart(state, 13)).toBe(16);
  });

  it('a drop on the last line stays at its start', () => {
    const state = EditorState.create({ doc: 'Only line' });

    expect(nearestLineStart(state, 8)).toBe(0);
  });

  it('puts each link on its own line', () => {
    const state = EditorState.create({ doc: 'A\n\nB' });

    const after = state.update(
      pictureLinksAt(state, 3, ['![one](assets/one.png)', '![two](assets/two.png)']),
    ).state;

    expect(after.doc.toString()).toBe('A\n\n![one](assets/one.png)\n![two](assets/two.png)\nB');
  });

  it('starts a new line after a document without a final line break', () => {
    const state = EditorState.create({ doc: 'A' });

    expect(state.update(pictureLinksAt(state, 1, ['![x](x.png)'])).state.doc.toString()).toBe(
      'A\n![x](x.png)\n',
    );
  });

  it('HTML with a remote image inserts a link', () => {
    expect(remotePictureMarkdown('<img src="https://example.com/a.png" alt="Logo">', parse)).toBe(
      '![Logo](https://example.com/a.png)',
    );
  });

  it('HTML with text is left to the normal paste', () => {
    expect(
      remotePictureMarkdown('<p>Hello <img src="https://example.com/a.png"></p>', parse),
    ).toBeUndefined();
    expect(remotePictureMarkdown('<p>Just text</p>', parse)).toBeUndefined();
  });

  it("escapes a pasted picture's alt text, so it cannot end the link early or start math", () => {
    const html = '<img src="https://example.com/a.png" alt="part ]2 [draft $5 Q&amp;amp;A \\">';

    expect(remotePictureMarkdown(html, parse)).toBe(
      String.raw`![part \]2 \[draft \$5 Q\&amp;A \\](https://example.com/a.png)`,
    );
  });

  it("drops backticks from a pasted picture's alt text, so it cannot close a code span open before the caret", () => {
    const html = '<img src="https://example.com/a.png" alt="run `npm test` ``twice``">';

    expect(remotePictureMarkdown(html, parse)).toBe('![run npm test twice](https://example.com/a.png)');
  });

  it("keeps a pasted picture's alt text on one line, so a blank line cannot end the paragraph", () => {
    const html = '<img src="https://example.com/a.png" alt="  First\n\nSecond\tline ">';

    expect(remotePictureMarkdown(html, parse)).toBe('![First Second line](https://example.com/a.png)');
  });

  it("escapes parentheses in a pasted picture's address, so they cannot end the link early", () => {
    const html = '<img src="https://example.com/chart(1).png?x=a)b" alt="Chart">';

    expect(remotePictureMarkdown(html, parse)).toBe(
      String.raw`![Chart](https://example.com/chart\(1\).png?x=a\)b)`,
    );
  });

  it("keeps an ampersand and a dollar sign in a pasted picture's address as written", () => {
    const html = '<img src="https://example.com/$x.png?w=1&amp;copy=2" alt="">';

    expect(remotePictureMarkdown(html, parse)).toBe(String.raw`![](https://example.com/\$x.png?w=1\&copy=2)`);
  });

  it("escapes a backslash in a pasted picture's address, so it cannot escape what follows", () => {
    const html = String.raw`<img src="https://example.com/a.png?q=a\(b" alt="">`;

    expect(remotePictureMarkdown(html, parse)).toBe(String.raw`![](https://example.com/a.png?q=a\\\(b)`);
  });

  it("encodes spaces, angle brackets and backticks in a pasted picture's address", () => {
    const html = '<img src="https://example.com/a b.png?q=<c>`d`" alt="">';

    expect(remotePictureMarkdown(html, parse)).toBe('![](https://example.com/a%20b.png?q=%3Cc%3E%60d%60)');
  });

  it('a picture whose address is not a web address is left to the normal paste', () => {
    expect(remotePictureMarkdown('<img src="https://" alt="x">', parse)).toBeUndefined();
    expect(remotePictureMarkdown('<img src="javascript:alert(1)" alt="x">', parse)).toBeUndefined();
    expect(remotePictureMarkdown('<img src="file:///C:/a.png" alt="x">', parse)).toBeUndefined();
  });

  it('a data or script address in any case is left to the normal paste', () => {
    expect(
      remotePictureMarkdown('<img src="data:image/png;base64,iVBORw0KGgo=" alt="x">', parse),
    ).toBeUndefined();
    expect(remotePictureMarkdown('<img src="JavaScript:alert(1)" alt="x">', parse)).toBeUndefined();
    expect(remotePictureMarkdown('<img src=" jAvAsCrIpT:alert(1)" alt="x">', parse)).toBeUndefined();
  });

  it('a relative address is left to the normal paste, even under a base address in the pasted html', () => {
    const html =
      '<base href="https://example.net/"><img src="a.png" alt="x"><img src="//example.net/b.png" alt="y">';

    expect(remotePictureMarkdown(html, parse)).toBeUndefined();
  });

  it("writes a pasted picture's scheme and host in lower case and keeps its path as written", () => {
    const html = '<img src="HTTPS://Example.COM/A.png" alt="">';

    expect(remotePictureMarkdown(html, parse)).toBe('![](https://example.com/A.png)');
  });

  it("encodes a backtick in a pasted picture's fragment, so it cannot start code", () => {
    const html = '<img src="https://example.com/a.png#part`x`" alt="">';

    expect(remotePictureMarkdown(html, parse)).toBe('![](https://example.com/a.png#part%60x%60)');
  });
});
