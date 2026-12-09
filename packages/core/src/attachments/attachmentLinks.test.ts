import { describe, expect, it } from 'vitest';
import {
  altTextOf,
  attachmentLinkTarget,
  escapeAltText,
  imageMarkdown,
  pastedImageName,
  withoutBackticks,
} from './attachmentLinks';

const LONG_SPACE_RUN = 300_000;

describe('attachment links', () => {
  it('space becomes %20', () => {
    expect(attachmentLinkTarget('assets/team photo.png')).toBe('assets/team%20photo.png');
  });

  it('parentheses are encoded', () => {
    expect(attachmentLinkTarget('assets/chart (1).png')).toBe('assets/chart%20%281%29.png');
  });

  it('an ampersand is encoded, so an entity name in a file name is not read as the character it stands for', () => {
    expect(attachmentLinkTarget('assets/&sol;x.png')).toBe('assets/%26sol;x.png');
  });

  it('a dollar sign is encoded, so inline math opened earlier on the line cannot end inside the link', () => {
    expect(attachmentLinkTarget('assets/$5.png')).toBe('assets/%245.png');
  });

  it('a backtick is encoded, so a code span opened earlier in the paragraph cannot end inside the link', () => {
    expect(attachmentLinkTarget('assets/a`b.png')).toBe('assets/a%60b.png');
  });

  it('uses forward slashes', () => {
    expect(attachmentLinkTarget('assets\\2026\\a.png')).toBe('assets/2026/a.png');
  });

  it('non-ASCII names are kept', () => {
    expect(attachmentLinkTarget('assets/Größe.png')).toBe('assets/Größe.png');
  });

  it('alt text comes from the file name', () => {
    expect(altTextOf('team-photo_2.png')).toBe('team photo 2');
  });

  it('writes an image link', () => {
    expect(imageMarkdown('assets/team photo.png')).toBe('![team photo](assets/team%20photo.png)');
  });

  it('escapes an unmatched closing bracket in the alt text, so it cannot end the link early', () => {
    expect(imageMarkdown('assets/part ]2.png')).toBe(String.raw`![part \]2](assets/part%20]2.png)`);
  });

  it('escapes an unmatched opening bracket in the alt text, so it cannot start a second link', () => {
    expect(imageMarkdown('assets/scan [draft.png')).toBe(
      String.raw`![scan \[draft](assets/scan%20[draft.png)`,
    );
  });

  it('drops backticks from the alt text, so they cannot close a code span opened earlier in the paragraph', () => {
    expect(imageMarkdown('assets/a`b ``c``.png')).toBe('![ab c](assets/a%60b%20%60%60c%60%60.png)');
  });

  it('keeps one space where a dropped backtick stood between words', () => {
    expect(withoutBackticks('run ` now')).toBe('run now');
    expect(withoutBackticks('run `` ` now')).toBe('run now');
    expect(withoutBackticks('run `npm test` now')).toBe('run npm test now');
  });

  it('leaves no space where a dropped backtick stood inside a word or at an end', () => {
    expect(withoutBackticks('a`b')).toBe('ab');
    expect(withoutBackticks('` run `')).toBe('run');
    expect(withoutBackticks('``c``')).toBe('c');
  });

  it('keeps spaces that stand away from backticks as written', () => {
    expect(withoutBackticks(' a  b ')).toBe(' a  b ');
  });

  it('reads a very long run of spaces in one pass', () => {
    const longSpaces = ' '.repeat(LONG_SPACE_RUN);

    expect(withoutBackticks(`a${longSpaces}b \` c`)).toBe(`a${longSpaces}b c`);
  });

  it('escapes an ampersand in the alt text, so an entity name in a file name stays as written', () => {
    expect(imageMarkdown('assets/Q&amp;A.png')).toBe(String.raw`![Q\&amp;A](assets/Q%26amp;A.png)`);
  });

  it('escapes a dollar sign in the alt text, so it cannot start inline math that swallows the link', () => {
    expect(imageMarkdown('assets/a $x.png')).toBe(String.raw`![a \$x](assets/a%20%24x.png)`);
  });

  it('escapes asterisks in the alt text, so they stay as written instead of turning into emphasis', () => {
    expect(imageMarkdown('assets/5*3*2.png')).toBe(String.raw`![5\*3\*2](assets/5*3*2.png)`);
  });

  it('escapes tildes, carets and equals signs in the alt text, so they cannot mark up the label', () => {
    expect(imageMarkdown('assets/H~2~O x^2^ ==a==.png')).toBe(
      String.raw`![H\~2\~O x\^2\^ \=\=a\=\=](assets/H~2~O%20x^2^%20==a==.png)`,
    );
  });

  it('escapes an angle bracket in the alt text, so it cannot start an autolink or a tag', () => {
    expect(imageMarkdown('assets/<https:y.com>.png')).toBe(
      String.raw`![\<https\:y.com>](assets/%3Chttps:y.com%3E.png)`,
    );
  });

  it('escapes underscores in a pasted alt text, so they cannot turn into emphasis', () => {
    expect(escapeAltText('a _b_ c')).toBe(String.raw`a \_b\_ c`);
  });

  it('escapes a pipe in a pasted alt text, so a picture pasted into a table cell cannot split it', () => {
    expect(escapeAltText('left | right')).toBe(String.raw`left \| right`);
  });

  it('escapes a backslash in the alt text, so it cannot escape the closing bracket', () => {
    expect(imageMarkdown(String.raw`assets/notes\.png`)).toBe(String.raw`![notes\\](assets/notes/.png)`);
  });

  it('puts a space into the end of a comment or CDATA section in the alt text, so the sanitizer keeps the alt', () => {
    expect(escapeAltText('a-->b')).toBe('a-- >b');
    expect(escapeAltText('a--!>b')).toBe('a--! >b');
    expect(escapeAltText('x]]>y')).toBe(String.raw`x\]\] >y`);
    expect(escapeAltText('a-->b-->c')).toBe('a-- >b-- >c');
  });

  it.each(['style', 'script', 'title', 'xmp', 'textarea', 'noscript', 'iframe', 'noembed', 'noframes'])(
    'puts a space into the closing tag of a raw-text %s element in the alt text, so the sanitizer keeps the alt',
    (tagName) => {
      expect(escapeAltText(`a</${tagName}>b`)).toBe(String.raw`a\< /${tagName}>b`);
    },
  );

  it('puts a space into the closing tag of a raw-text element written in capitals', () => {
    expect(escapeAltText('</SCRIPT>')).toBe(String.raw`\< /SCRIPT>`);
  });

  it('leaves the closing tag of any other element in the alt text as written', () => {
    expect(escapeAltText('</b>')).toBe(String.raw`\</b>`);
  });

  it('pasted name uses the document name and time', () => {
    expect(pastedImageName('Guide.md', new Date(2026, 10, 13, 9, 5, 7))).toBe(
      'Guide 2026-11-13 09-05-07.png',
    );
  });
});
