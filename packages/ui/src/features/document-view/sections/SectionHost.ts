import { createDocumentModel, type DocumentModel, type RenderedSection } from '@mdx/renderer';

/** Where things are on screen, in pixels from the top of the container; tests give fixed numbers. */
export interface SectionLayout {
  /** The part of the container shown in the scroll area. */
  visibleBand(): { readonly top: number; readonly bottom: number };
  /** The height a drawn section takes. */
  heightOf(section: HTMLElement): number;
  /** Scrolls so that this point of the container is at the top of the scroll area. */
  scrollTo(top: number): void;
  /** Calls back when a drawn section changes height, as when a picture loads; gives a way to stop. */
  observeHeight(section: HTMLElement, onChange: () => void): () => void;
}

export interface SectionHostParts {
  readonly container: HTMLElement;
  readonly sections: readonly RenderedSection[];
  readonly layout: SectionLayout;
  /** Post-processes a section once its HTML is in the page: code colouring, formulas, pictures. */
  readonly decorate: (section: HTMLElement, isStillDrawn: () => boolean) => void;
}

export const SECTION_CLASS = 'document-section';
/** Sections this many screens above and below the visible part stay drawn, ready for scrolling. */
const SCREENS_DRAWN_AROUND = 2;
/** The most elements kept drawn at a time; the farthest sections leave first beyond it. */
export const MAX_DRAWN_ELEMENTS = 6000;
/** A guess at the height of a source line, until a section has been drawn and measured. */
const FIRST_GUESS_LINE_HEIGHT_PX = 20;

interface HostedSection {
  readonly element: HTMLElement;
  readonly source: RenderedSection;
  height: number | undefined;
  elementCount: number;
  /** Which drawing of the section is in the page; 0 while it is a placeholder. */
  drawing: number;
  stopObserving: () => void;
}

interface ReadingPlace {
  readonly section: HostedSection;
  /** How far the top of the scroll area is into the section, in pixels. */
  readonly offset: number;
}

/**
 * Shows a long document as sections: those around the reading place are drawn, the others are
 * placeholders hidden from assistive technology. A placeholder keeps the height its section had
 * when it was last drawn; one never drawn takes a height guessed from its lines and the sections
 * measured so far. Sections are drawn only as they come near the reading place: drawing every
 * section once to measure it would leave the webview holding memory for all of them. Whenever a
 * height changes above the reading place, the scroll position moves with it, so the text being
 * read stays where it is.
 */
export class SectionHost {
  private readonly hosted: HostedSection[];
  private model: DocumentModel | undefined;
  private measuredLines = 0;
  private measuredHeight = 0;
  private isStopped = false;
  private drawings = 0;

  constructor(private readonly parts: SectionHostParts) {
    this.hosted = parts.sections.map((source) => ({
      element: placeholderElement(parts.container.ownerDocument, source),
      source,
      height: undefined,
      elementCount: 0,
      drawing: 0,
      stopObserving: () => undefined,
    }));
    parts.container.replaceChildren(...this.hosted.map((section) => section.element));
  }

  /** Draws what is on screen. */
  start(): void {
    this.update();
  }

  /** Draws what came into view and lets far-off sections leave; called as the area scrolls. */
  update(): void {
    if (this.isStopped) return;
    this.keepingReadingPlace(() => {
      const near = this.drawNearSections();
      for (const section of this.hosted) if (!near.has(section)) this.undraw(section);
      this.keepWithinElementCap(near);
    });
  }

  /**
   * Draws the sections near the reading place, nearest first, looking again after each one: a
   * drawn section's real height can put the others it seemed to bring near out of reach. Drawing
   * stops at the element cap, so sections whose height is still a poor guess cannot draw too many.
   */
  private drawNearSections(): Set<HostedSection> {
    let near = this.nearSections();
    let elementCount = 0;
    for (let next = this.nearestUndrawn(near); next; next = this.nearestUndrawn(near)) {
      this.draw(next);
      elementCount += next.elementCount;
      if (elementCount > MAX_DRAWN_ELEMENTS) break;
      near = this.nearSections();
    }
    return near;
  }

  private nearestUndrawn(near: ReadonlySet<HostedSection>): HostedSection | undefined {
    let nearest: HostedSection | undefined;
    for (const section of near) {
      if (section.drawing > 0) continue;
      if (!nearest || this.distanceFromView(section) < this.distanceFromView(nearest)) nearest = section;
    }
    return nearest;
  }

  /** Draws a section now, such as the target of a link, and gives its element. */
  sectionElement(index: number): HTMLElement | undefined {
    const section = this.hosted[index];
    if (section) this.keepingReadingPlace(() => this.draw(section));
    return section?.element;
  }

  /** Scrolls to a zero-based line of the document, drawing its section first. */
  scrollToLine(line: number): void {
    const section = this.sectionOfLine(line);
    if (!section) return;
    this.draw(section);
    const { firstLine, endLine } = section.source;
    const fraction = endLine > firstLine ? (line - firstLine) / (endLine - firstLine) : 0;
    this.parts.layout.scrollTo(this.topOf(section) + fraction * this.heightOf(section));
    this.update();
  }

  /** The line of the document at the top of the scroll area, which stays right while heights are guesses. */
  lineAtTop(): number {
    const place = this.readingPlace();
    if (!place) return 0;
    const { firstLine, endLine } = place.section.source;
    const height = this.heightOf(place.section);
    return firstLine + (height > 0 ? (place.offset / height) * (endLine - firstLine) : 0);
  }

  stop(): void {
    this.isStopped = true;
    for (const section of this.hosted) section.stopObserving();
  }

  /**
   * Draws the section holding the first of these ids that the document has, such as a heading a
   * link points to, and gives the element with that id.
   */
  drawAnchor(ids: readonly string[]): HTMLElement | undefined {
    this.model ??= createDocumentModel(this.parts.sections, this.parts.container.ownerDocument);
    for (const id of ids) {
      const index = this.model.sectionOfAnchor(id);
      if (index === undefined) continue;
      const anchor = this.sectionElement(index)?.querySelector<HTMLElement>(`[id="${CSS.escape(id)}"]`);
      if (anchor) return anchor;
    }
    return undefined;
  }

  /** The last heading before the section at the top of the scroll area, for when none of it is drawn. */
  headingBeforeReadingPlace(): string | undefined {
    const place = this.readingPlace();
    const index = place ? this.hosted.indexOf(place.section) : this.hosted.length;
    return this.hosted
      .slice(0, index)
      .flatMap((section) => section.source.headingIds)
      .at(-1);
  }

  /** The lines of the document, front matter included, which positions are given in. */
  get lineCount(): number {
    return this.hosted.at(-1)?.source.endLine ?? 0;
  }

  private sectionOfLine(line: number): HostedSection | undefined {
    const index = this.hosted.findIndex((section) => line < section.source.endLine);
    return this.hosted[index === -1 ? this.hosted.length - 1 : index];
  }

  private keepingReadingPlace(change: () => void): void {
    const place = this.readingPlace();
    const topBefore = place ? this.topOf(place.section) : 0;
    change();
    if (!place) return;
    const shift = this.topOf(place.section) - topBefore;
    if (shift !== 0) this.parts.layout.scrollTo(topBefore + shift + place.offset);
  }

  private readingPlace(): ReadingPlace | undefined {
    const { top } = this.parts.layout.visibleBand();
    let sectionTop = 0;
    for (const section of this.hosted) {
      const sectionBottom = sectionTop + this.heightOf(section);
      if (sectionBottom > top) return { section, offset: top - sectionTop };
      sectionTop = sectionBottom;
    }
    return undefined;
  }

  private topOf(target: HostedSection): number {
    let top = 0;
    for (const section of this.hosted) {
      if (section === target) return top;
      top += this.heightOf(section);
    }
    return top;
  }

  private nearSections(): Set<HostedSection> {
    const { top, bottom } = this.parts.layout.visibleBand();
    const margin = (bottom - top) * SCREENS_DRAWN_AROUND;
    return new Set(this.sectionsBetween(top - margin, bottom + margin));
  }

  private keepWithinElementCap(near: ReadonlySet<HostedSection>): void {
    const drawn = [...near].filter((section) => section.drawing > 0);
    let elementCount = drawn.reduce((count, section) => count + section.elementCount, 0);
    const { top, bottom } = this.parts.layout.visibleBand();
    const visible = new Set(this.sectionsBetween(top, bottom));
    const farthestFirst = drawn
      .filter((section) => !visible.has(section))
      .sort((first, second) => this.distanceFromView(second) - this.distanceFromView(first));
    for (const section of farthestFirst) {
      if (elementCount <= MAX_DRAWN_ELEMENTS) return;
      elementCount -= section.elementCount;
      this.undraw(section);
    }
  }

  private sectionsBetween(top: number, bottom: number): HostedSection[] {
    let sectionTop = 0;
    return this.hosted.filter((section) => {
      const sectionBottom = sectionTop + this.heightOf(section);
      const isBetween = sectionBottom >= top && sectionTop <= bottom;
      sectionTop = sectionBottom;
      return isBetween;
    });
  }

  private distanceFromView(section: HostedSection): number {
    const { top, bottom } = this.parts.layout.visibleBand();
    const sectionTop = this.topOf(section);
    return Math.max(top - (sectionTop + this.heightOf(section)), sectionTop - bottom, 0);
  }

  private heightOf(section: HostedSection): number {
    return section.height ?? linesOf(section.source) * this.lineHeightGuess();
  }

  private draw(section: HostedSection): void {
    if (section.drawing > 0) return;
    this.drawings += 1;
    const drawing = (section.drawing = this.drawings);
    const { element } = section;
    element.removeAttribute('aria-hidden');
    element.style.removeProperty('height');
    element.innerHTML = section.source.html();
    section.elementCount = element.getElementsByTagName('*').length;
    const height = this.parts.layout.heightOf(element);
    if (section.height === undefined && height > 0) this.learnFrom(section, height);
    section.height = height;
    section.stopObserving = this.parts.layout.observeHeight(element, () => {
      if (section.drawing === drawing) this.keepingReadingPlace(() => this.remeasure(section));
    });
    this.parts.decorate(element, () => section.drawing === drawing && !this.isStopped);
  }

  private remeasure(section: HostedSection): void {
    section.height = this.parts.layout.heightOf(section.element);
  }

  private undraw(section: HostedSection): void {
    if (section.drawing === 0) return;
    section.stopObserving();
    this.remeasure(section);
    section.drawing = 0;
    makePlaceholder(section.element, this.heightOf(section));
  }

  private lineHeightGuess(): number {
    return this.measuredLines > 0 ? this.measuredHeight / this.measuredLines : FIRST_GUESS_LINE_HEIGHT_PX;
  }

  /** A section measured for the first time improves the guess for those never drawn. */
  private learnFrom(section: HostedSection, height: number): void {
    this.measuredLines += linesOf(section.source);
    this.measuredHeight += height;
    for (const other of this.hosted) {
      if (other.height === undefined && other.drawing === 0)
        other.element.style.height = `${String(this.heightOf(other))}px`;
    }
  }
}

function linesOf(section: RenderedSection): number {
  return Math.max(section.endLine - section.firstLine, 1);
}

/**
 * A section's element carries the line it starts on, as rendered blocks do, so the preview beside
 * the editor keeps in step through placeholders.
 */
function placeholderElement(document: Document, section: RenderedSection): HTMLElement {
  const element = document.createElement('div');
  element.className = SECTION_CLASS;
  element.dataset.mdxSourceLine = String(section.firstLine);
  makePlaceholder(element, linesOf(section) * FIRST_GUESS_LINE_HEIGHT_PX);
  return element;
}

function makePlaceholder(element: HTMLElement, height: number): void {
  element.replaceChildren();
  element.setAttribute('aria-hidden', 'true');
  element.style.height = `${String(height)}px`;
}
