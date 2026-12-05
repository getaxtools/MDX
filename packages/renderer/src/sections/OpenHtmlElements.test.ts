import { describe, expect, it } from 'vitest';
import { OpenHtmlElements } from './OpenHtmlElements';

const SAME_BLOCK = 0;

function isOpenAfter(...pieces: string[]): boolean {
  const openElements = new OpenHtmlElements();
  for (const piece of pieces) openElements.read(piece, SAME_BLOCK);
  return openElements.isAnyOpen;
}

describe('OpenHtmlElements', () => {
  it('closes an element at its closing tag', () => {
    expect(isOpenAfter('<details><summary>a</summary>', '</details>')).toBe(false);
  });

  it('does not read a closing tag inside a comment', () => {
    expect(isOpenAfter('<details>', '<!-- </details> -->')).toBe(true);
    expect(isOpenAfter('<details>', '<!--> </details>')).toBe(false);
  });

  it('does not read a closing tag inside a quoted attribute value', () => {
    expect(isOpenAfter('<details>', '<img alt="a > </details>">')).toBe(true);
    expect(isOpenAfter('<details>', "<img alt='</details>'>")).toBe(true);
  });

  it('ends an unquoted attribute value at whitespace or the end of the tag', () => {
    expect(isOpenAfter('<details><img alt=a/>', '</details>')).toBe(false);
  });

  it('does not read a closing tag inside a bogus comment', () => {
    expect(isOpenAfter('<details>', '<!x </details> >')).toBe(true);
    expect(isOpenAfter('<details>', '<?x </details> ?>')).toBe(true);
    expect(isOpenAfter('<div>', '</ </div>')).toBe(true);
  });

  it('keeps a non-void element written self-closing open', () => {
    expect(isOpenAfter('<div class="box"/>')).toBe(true);
    expect(isOpenAfter('<br/><img src="a.png"/><svg/>')).toBe(false);
  });

  it('honours self-closing tags inside SVG and MathML', () => {
    expect(isOpenAfter('<svg><path d="M0 0"/><g><circle/></g></svg>')).toBe(false);
    expect(isOpenAfter('<math><mspace/></math>')).toBe(false);
  });

  it('closes the inner SVG elements with the SVG element', () => {
    expect(isOpenAfter('<svg><g><rect>', '</svg>')).toBe(false);
  });

  it('stops cutting after HTML inside SVG, which leaves the picture early', () => {
    expect(isOpenAfter('<svg><div>', '</div></svg>')).toBe(true);
    expect(isOpenAfter('<svg></div>')).toBe(true);
  });

  it('reads raw text only up to its own closing tag', () => {
    expect(isOpenAfter('<div><textarea></div></textarea>', '</div>')).toBe(false);
    expect(isOpenAfter('<div><xmp></div></xmp>')).toBe(true);
    expect(isOpenAfter('<script>', 'a = "</div>"', '</SCRIPT >')).toBe(false);
    expect(isOpenAfter('<style>a</styles></style>')).toBe(false);
  });

  it('stops cutting after a comment opener inside a script', () => {
    expect(isOpenAfter('<script><!-- </script> --></script>')).toBe(true);
  });

  it('never closes plain text', () => {
    expect(isOpenAfter('<plaintext>', '</plaintext>')).toBe(true);
  });

  it('stops cutting after markup that is not finished', () => {
    expect(isOpenAfter('<div title="never closed>', '</div>">')).toBe(true);
    expect(isOpenAfter('<!-- never closed')).toBe(true);
    expect(isOpenAfter('<div')).toBe(true);
  });

  it('closes an element only when it is the innermost one open', () => {
    expect(isOpenAfter('<div><span>', '</div>')).toBe(true);
  });

  it('does not close an element opened in another markdown block', () => {
    const openElements = new OpenHtmlElements();

    openElements.read('<details>', -1);
    openElements.read('</details>', 7);

    expect(openElements.isAnyOpen).toBe(true);
  });

  it('stops cutting when an SVG element is closed from another markdown block', () => {
    const openElements = new OpenHtmlElements();

    openElements.read('<svg><g>', -1);
    openElements.read('</svg>', 7);
    openElements.read('</svg>', -1);

    expect(openElements.isAnyOpen).toBe(true);
  });

  it('reads tag names without regard to ASCII case', () => {
    expect(isOpenAfter('<DIV>', '</Div>')).toBe(false);
  });

  it('reads text with a lone angle bracket as text', () => {
    expect(isOpenAfter('a < b and 1 <2')).toBe(false);
  });
});
