import { describe, expect, it } from 'vitest';
import { altTextOf, attachmentLinkTarget, imageMarkdown, pastedImageName } from './attachmentLinks';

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

  it('escapes a backtick in the alt text, so it cannot start code that swallows the link', () => {
    expect(imageMarkdown('assets/a`b.png')).toBe('![a\\`b](assets/a`b.png)');
  });

  it('escapes an ampersand in the alt text, so an entity name in a file name stays as written', () => {
    expect(imageMarkdown('assets/Q&amp;A.png')).toBe(String.raw`![Q\&amp;A](assets/Q%26amp;A.png)`);
  });

  it('escapes a dollar sign in the alt text, so it cannot start inline math that swallows the link', () => {
    expect(imageMarkdown('assets/a $x.png')).toBe(String.raw`![a \$x](assets/a%20%24x.png)`);
  });

  it('escapes a backslash in the alt text, so it cannot escape the closing bracket', () => {
    expect(imageMarkdown(String.raw`assets/notes\.png`)).toBe(String.raw`![notes\\](assets/notes/.png)`);
  });

  it('pasted name uses the document name and time', () => {
    expect(pastedImageName('Guide.md', new Date(2026, 10, 13, 9, 5, 7))).toBe(
      'Guide 2026-11-13 09-05-07.png',
    );
  });
});
