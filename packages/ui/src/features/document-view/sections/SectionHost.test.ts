import { createMarkdownRenderer, type RenderedSection } from '@mdx/renderer';
import { describe, expect, it, vi } from 'vitest';
import { readSourceLineAnchors } from '../../editing/sourceLineScroll';
import { MAX_DRAWN_ELEMENTS, SectionHost, type SectionLayout } from './SectionHost';

const SECTION_HEIGHT_PX = 1000;
const SCREEN_HEIGHT_PX = 500;
/** Long enough for a heading and its paragraph, so each part of the test documents is one section. */
const PART_LENGTH = 20;
const renderer = createMarkdownRenderer({ window });

function sectionsOf(count: number): readonly RenderedSection[] {
  const source = Array.from(
    { length: count },
    (_, index) => `## Part ${String(index)}\n\nText of part ${String(index)}.`,
  );
  return renderer.renderSections(source.join('\n\n'), PART_LENGTH).sections;
}

interface View {
  scrollTop: number;
  /** Heights of drawn sections by their heading, for those that are not 1,000 px high. */
  readonly heights: Map<string, number>;
  readonly heightObservers: Map<string, () => void>;
}

function newView(scrollTop = 0): View {
  return { scrollTop, heights: new Map(), heightObservers: new Map() };
}

function headingOf(section: HTMLElement): string {
  return section.querySelector('h2')?.textContent ?? '';
}

/** Drawn sections are 1,000 px high unless the view says otherwise; the screen shows 500 px. */
function viewLayout(view: View): SectionLayout {
  return {
    visibleBand: () => ({ top: view.scrollTop, bottom: view.scrollTop + SCREEN_HEIGHT_PX }),
    heightOf: (section) => view.heights.get(headingOf(section)) ?? SECTION_HEIGHT_PX,
    scrollTo: (top) => (view.scrollTop = top),
    observeHeight(section, onChange) {
      const heading = headingOf(section);
      view.heightObservers.set(heading, onChange);
      return () => view.heightObservers.delete(heading);
    },
  };
}

function hostFor(sections: readonly RenderedSection[], view = newView()) {
  const container = document.createElement('article');
  const decorate = vi.fn();
  const host = new SectionHost({ container, sections, layout: viewLayout(view), decorate });
  const drawnTexts = () =>
    [...container.children]
      .filter((element) => !element.hasAttribute('aria-hidden'))
      .map((element) => element.querySelector('h2')?.textContent);
  return { host, container, decorate, view, drawnTexts };
}

describe('SectionHost', () => {
  it('the first screen is drawn before the rest', () => {
    const { host, drawnTexts, container } = hostFor(sectionsOf(20));

    host.start();

    expect(drawnTexts()).toContain('Part 0');
    expect(drawnTexts().length).toBeLessThan(20);
    expect(container.children).toHaveLength(20);
  });

  it('far-off sections leave the page', () => {
    const { host, view, drawnTexts } = hostFor(sectionsOf(20));
    host.start();

    view.scrollTop = 15 * SECTION_HEIGHT_PX;
    host.update();

    expect(drawnTexts()).not.toContain('Part 0');
    expect(drawnTexts()).toContain('Part 15');
    expect(drawnTexts().length).toBeLessThanOrEqual(5);
  });

  it('keeps placeholders at the height their sections were drawn at, hidden from assistive technology', () => {
    const { host, container, view } = hostFor(sectionsOf(20));
    host.start();
    view.scrollTop = 15 * SECTION_HEIGHT_PX;
    host.update();

    const placeholder = container.children[0] as HTMLElement;

    expect(placeholder.getAttribute('aria-hidden')).toBe('true');
    expect(placeholder.style.height).toBe(`${String(SECTION_HEIGHT_PX)}px`);
    expect(placeholder.childNodes).toHaveLength(0);
  });

  it('stops drawing once stopped', () => {
    const { host, view, decorate } = hostFor(sectionsOf(20));
    host.start();
    const decoratedBeforeStop = decorate.mock.calls.length;

    host.stop();
    view.scrollTop = 15 * SECTION_HEIGHT_PX;
    host.update();

    expect(decorate.mock.calls.length).toBe(decoratedBeforeStop);
  });

  it('tells decorating when a section has left the page', () => {
    const { host, view, decorate } = hostFor(sectionsOf(20));
    host.start();
    const [, isStillDrawn] = decorate.mock.calls[0] as [HTMLElement, () => boolean];

    expect(isStillDrawn()).toBe(true);
    view.scrollTop = 15 * SECTION_HEIGHT_PX;
    host.update();

    expect(isStillDrawn()).toBe(false);
  });

  it('draws a section asked for, such as the target of a link', () => {
    const { host } = hostFor(sectionsOf(20));
    host.start();

    expect(host.sectionElement(18)?.querySelector('h2')?.textContent).toBe('Part 18');
  });

  it('the farthest drawn sections leave first beyond the element cap', () => {
    const items = Array.from({ length: MAX_DRAWN_ELEMENTS / 2 }, (_, index) => `- item ${String(index)}`);
    const part = (index: number) => `## Part ${String(index)}\n\n${items.join('\n')}`;
    // Sections alternate: a heading, then its list of half the cap; each is 100 px high.
    const { sections } = renderer.renderSections([0, 1, 2].map(part).join('\n\n'), 1);
    const container = document.createElement('article');
    const host = new SectionHost({
      container,
      sections,
      layout: { ...viewLayout(newView()), visibleBand: () => ({ top: 0, bottom: 100 }), heightOf: () => 100 },
      decorate: () => undefined,
    });

    host.start();
    host.update();

    const drawn = [...container.children].map((element) => !element.hasAttribute('aria-hidden'));
    expect(drawn).toEqual([true, true, true, false, false, false]);
    expect(container.getElementsByTagName('*').length).toBeLessThanOrEqual(MAX_DRAWN_ELEMENTS);
  });

  it('guesses the height of sections not yet drawn from those drawn', () => {
    const sections = sectionsOf(20);
    const { host, container } = hostFor(sections);

    host.start();

    const drawnLines = (sections[0]?.endLine ?? 0) - (sections[0]?.firstLine ?? 0);
    const farLines = (sections[19]?.endLine ?? 0) - (sections[19]?.firstLine ?? 0);
    expect((container.children[19] as HTMLElement).style.height).toBe(
      `${String((SECTION_HEIGHT_PX / drawnLines) * Math.max(farLines, 1))}px`,
    );
  });

  it('the current heading follows the scroll through placeholders', () => {
    const sections = sectionsOf(20);
    const { host } = hostFor(sections);

    host.scrollToLine(sections[15]?.firstLine ?? 0);

    expect(host.headingBeforeReadingPlace()).toBe('mdx-part-14');
  });

  it('draws the section that holds an id and gives its element', () => {
    const { host } = hostFor(sectionsOf(20));
    host.start();

    expect(host.drawAnchor(['mdx-missing', 'mdx-part-17'])?.textContent).toBe('Part 17');
  });

  it('editing the middle of a large document: the preview beside the editor finds the lines of sections not drawn', () => {
    const sections = sectionsOf(20);
    const { host, container } = hostFor(sections);
    host.start();

    const lines = readSourceLineAnchors(container, host.lineCount).map((anchor) => anchor.line);

    expect(container.children[10]?.getAttribute('aria-hidden')).toBe('true');
    expect(lines).toContain(sections[10]?.firstLine);
  });

  describe('the reading place', () => {
    it('opens at a line, drawing its section first', () => {
      const sections = sectionsOf(20);
      const { host, drawnTexts, view } = hostFor(sections);
      const line = sections[12]?.firstLine ?? 0;

      host.scrollToLine(line);

      expect(drawnTexts()).toContain('Part 12');
      expect(host.lineAtTop()).toBe(line);
      expect(view.scrollTop).toBeGreaterThan(0);
    });

    it('the scroll position does not jump as the sections above are drawn and measured', () => {
      const sections = sectionsOf(20);
      const { host, view } = hostFor(sections);
      host.scrollToLine(sections[12]?.firstLine ?? 0);
      const lineBefore = host.lineAtTop();

      view.scrollTop -= SCREEN_HEIGHT_PX;
      host.update();
      view.scrollTop += SCREEN_HEIGHT_PX;

      expect(host.lineAtTop()).toBe(lineBefore);
    });

    it('a section with pictures keeps its place when they load above the reading place', () => {
      const sections = sectionsOf(20);
      const { host, view } = hostFor(sections);
      host.scrollToLine(sections[1]?.firstLine ?? 0);
      const lineBefore = host.lineAtTop();
      const scrollBefore = view.scrollTop;

      view.heights.set('Part 0', SECTION_HEIGHT_PX + 300);
      view.heightObservers.get('Part 0')?.();

      expect(view.scrollTop).toBe(scrollBefore + 300);
      expect(host.lineAtTop()).toBe(lineBefore);
    });

    it('keeps a placeholder at the height its pictures gave it', () => {
      const sections = sectionsOf(20);
      const { host, view, container } = hostFor(sections);
      host.start();
      view.heights.set('Part 0', SECTION_HEIGHT_PX + 300);
      view.heightObservers.get('Part 0')?.();

      view.scrollTop = 15 * SECTION_HEIGHT_PX;
      host.update();

      expect((container.children[0] as HTMLElement).style.height).toBe(
        `${String(SECTION_HEIGHT_PX + 300)}px`,
      );
    });
  });
});
