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
  const decorate = vi.fn<(section: HTMLElement, isStillDrawn: () => boolean) => Promise<unknown>>(() =>
    Promise.resolve(),
  );
  const host = new SectionHost({ container, sections, layout: viewLayout(view), decorate });
  const drawnTexts = () =>
    [...container.children]
      .filter((element) => !element.hasAttribute('data-placeholder'))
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

  it('keeps placeholders at the height their sections were drawn at', () => {
    const { host, container, view } = hostFor(sectionsOf(20));
    host.start();
    view.scrollTop = 15 * SECTION_HEIGHT_PX;
    host.update();

    const placeholder = container.children[0] as HTMLElement;

    expect(placeholder.hasAttribute('data-placeholder')).toBe(true);
    expect(placeholder.style.height).toBe(`${String(SECTION_HEIGHT_PX)}px`);
  });

  describe('for screen readers', () => {
    it('placeholders are not read, apart from the headings of their sections', () => {
      const { sections } = renderer.renderSections('## Part 0\n\nText 0.\n\nText without a heading.', 1);
      const container = document.createElement('article');
      const host = new SectionHost({
        container,
        sections,
        layout: { ...viewLayout(newView()), visibleBand: () => ({ top: 100_000, bottom: 100_500 }) },
        decorate: () => Promise.resolve(),
      });
      host.start();

      const [withHeading, paragraph, withoutHeading] = [...container.children];

      expect(withHeading?.textContent).toBe('Part 0');
      expect(withHeading?.querySelector('p')).toBeNull();
      expect(paragraph?.getAttribute('aria-hidden')).toBe('true');
      expect(withoutHeading?.getAttribute('aria-hidden')).toBe('true');
      expect(withoutHeading?.childNodes).toHaveLength(0);
    });

    it('light sections keep heading levels and ids', () => {
      const { sections } = renderer.renderSections('# Top\n\n### Deep *heading*', 1000);
      const container = document.createElement('article');
      const host = new SectionHost({
        container,
        sections,
        layout: { ...viewLayout(newView()), visibleBand: () => ({ top: 100_000, bottom: 100_500 }) },
        decorate: () => Promise.resolve(),
      });
      host.start();

      const headings = [...container.querySelectorAll('h1, h3')].map((heading) => [
        heading.tagName,
        heading.id,
        heading.textContent,
      ]);

      expect(headings).toEqual([
        ['H1', 'mdx-top', 'Top'],
        ['H3', 'mdx-deep-heading', 'Deep heading'],
      ]);
      expect(container.children[0]?.hasAttribute('data-placeholder')).toBe(true);
    });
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

  it('keeps every section drawn for printing, even through a scroll, until let go', () => {
    const { host, view, drawnTexts } = hostFor(sectionsOf(20));
    host.start();
    host.drawAll();

    view.scrollTop = 15 * SECTION_HEIGHT_PX;
    host.update();
    const drawnWhileHeld = drawnTexts().length;
    host.letFarSectionsGo();

    expect(drawnWhileHeld).toBe(20);
    expect(drawnTexts()).not.toContain('Part 0');
    expect(drawnTexts()).toContain('Part 15');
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
      decorate: () => Promise.resolve(),
    });

    host.start();
    host.update();

    const drawn = [...container.children].map((element) => !element.hasAttribute('data-placeholder'));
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

    expect(container.children[10]?.hasAttribute('data-placeholder')).toBe(true);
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

  describe('a document rendered again', () => {
    function partsSource(count: number, changed?: { readonly index: number; readonly text: string }) {
      return Array.from({ length: count }, (_, index) =>
        index === changed?.index
          ? changed.text
          : `## Part ${String(index)}\n\nText of part ${String(index)}.`,
      ).join('\n\n');
    }

    it('only changed sections are redrawn', () => {
      const first = renderer.renderSections(partsSource(20), PART_LENGTH, {
        includeSourceLines: true,
      }).sections;
      const { host, container, decorate } = hostFor(first);
      host.start();
      const drawnBefore = [...container.children].filter(
        (element) => !element.hasAttribute('data-placeholder'),
      );
      decorate.mockClear();

      const changed = { index: 1, text: '## Part 1\n\nNew text of part 1.' };
      host.replaceSections(
        renderer.renderSections(partsSource(20, changed), PART_LENGTH, { includeSourceLines: true }).sections,
      );

      expect(container.children[0]).toBe(drawnBefore[0]);
      expect(container.children[1]?.textContent).toContain('New text of part 1.');
      expect(decorate).toHaveBeenCalledTimes(1);
    });

    it('a section kept below a longer one takes its new lines', () => {
      const first = renderer.renderSections(partsSource(20), PART_LENGTH, {
        includeSourceLines: true,
      }).sections;
      const { host, container } = hostFor(first);
      host.start();
      const longer = { index: 0, text: '## Part 0\n\nText of part 0,\nnow on two lines.' };
      const second = renderer.renderSections(partsSource(20, longer), PART_LENGTH, {
        includeSourceLines: true,
      }).sections;
      host.replaceSections(second);

      const part1 = container.children[1] as HTMLElement;
      expect(part1.dataset.mdxSourceLine).toBe(String(second[1]?.firstLine));
      expect(part1.querySelector<HTMLElement>('h2')?.dataset.mdxSourceLine).toBe(
        String(second[1]?.firstLine),
      );
    });
  });
});
