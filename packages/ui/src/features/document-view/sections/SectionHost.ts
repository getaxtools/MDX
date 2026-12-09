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
  readonly decorate: (section: HTMLElement, isStillDrawn: () => boolean) => Promise<unknown>;
}

export const SECTION_CLASS = 'document-section';
const LIGHT_HEADINGS_CLASS = 'document-section-headings';
/** Sections this many screens above and below the visible part stay drawn, ready for scrolling. */
const SCREENS_DRAWN_AROUND = 2;
/** The most elements kept drawn at a time; the farthest sections leave first beyond it. */
export const MAX_DRAWN_ELEMENTS = 6000;
/** A guess at the height of a source line, until a section has been drawn and measured. */
const FIRST_GUESS_LINE_HEIGHT_PX = 20;

interface HostedSection {
  readonly element: HTMLElement;
  source: RenderedSection;
  height: number | undefined;
  elementCount: number;
  /** Which drawing of the section is in the page; 0 while it is a placeholder. */
  drawing: number;
  stopObserving: () => void;
}

interface ReadingPlace {
  readonly section: HostedSection;
  /** How far the top of the scroll area is into the section, in pixels; less than 0 above its start. */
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
  private hosted: HostedSection[];
  private shownSections: readonly RenderedSection[];
  private readonly decorating = new Set<Promise<unknown>>();
  private model: DocumentModel | undefined;
  private measuredLines = 0;
  private measuredHeight = 0;
  private isGuessChanged = false;
  private isStopped = false;
  private isHoldingAll = false;
  private drawings = 0;

  constructor(private readonly parts: SectionHostParts) {
    this.shownSections = parts.sections;
    this.hosted = parts.sections.map((source) => this.hostedSectionOf(source));
    parts.container.replaceChildren(...this.hosted.map((section) => section.element));
  }

  /**
   * Shows the document rendered again, as after an edit or a change on disk: sections that draw
   * the same keep their element, height and drawing, with their lines moved; only the changed run
   * of sections between them becomes new placeholders, which are drawn if near the reading place.
   */
  replaceSections(sections: readonly RenderedSection[]): void {
    if (this.isStopped) return;
    this.shownSections = sections;
    const replacements = new Map<HostedSection, HostedSection>();
    this.keepingReadingPlace(
      () => {
        const old = this.hosted;
        const before = sameKeysFromStart(old, sections);
        const after = sameKeysFromEnd(old, sections, before);
        const removed = old.slice(before, old.length - after);
        const added = sections
          .slice(before, sections.length - after)
          .map((source) => this.hostedSectionOf(source));
        const kept = [...old.slice(0, before), ...old.slice(old.length - after)];
        const keptSources = [...sections.slice(0, before), ...sections.slice(sections.length - after)];
        kept.forEach((section, index) => {
          const source = keptSources[index];
          if (source) moveLines(section, source);
        });
        for (const section of removed) {
          section.stopObserving();
          section.element.remove();
        }
        const next = old[old.length - after]?.element ?? null;
        for (const section of added) this.parts.container.insertBefore(section.element, next);
        this.hosted = [...old.slice(0, before), ...added, ...old.slice(old.length - after)];
        this.model = undefined;
        this.takeOver(removed, added, replacements);
      },
      (section) => replacements.get(section),
    );
    this.update();
  }

  /**
   * Each changed section takes the place of the one it replaces: its height to start with, and
   * drawn at once if that one was drawn, so the text being read is back in the page in the same frame.
   */
  private takeOver(
    removed: readonly HostedSection[],
    added: readonly HostedSection[],
    replacements: Map<HostedSection, HostedSection>,
  ): void {
    removed.forEach((section, index) => {
      const replacement = added[Math.min(index, added.length - 1)];
      if (!replacement) return;
      replacements.set(section, replacement);
      if (removed.length !== added.length) return;
      replacement.height = section.height;
      if (section.drawing > 0) this.draw(replacement);
      else if (section.height !== undefined) replacement.element.style.height = `${String(section.height)}px`;
    });
  }

  private hostedSectionOf(source: RenderedSection): HostedSection {
    return {
      element: placeholderElement(this.parts.container.ownerDocument, source),
      source,
      height: undefined,
      elementCount: 0,
      drawing: 0,
      stopObserving: () => undefined,
    };
  }

  /** The sections shown, as last given. */
  get sections(): readonly RenderedSection[] {
    return this.shownSections;
  }

  /** Draws what is on screen. */
  start(): void {
    this.update();
  }

  /** Draws what came into view and lets far-off sections leave; called as the area scrolls. */
  update(): void {
    if (this.isStopped) return;
    if (this.isHoldingAll) {
      this.drawAll();
      return;
    }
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

  /** Draws every section, as for printing, and keeps them drawn through scrolls until let go. */
  drawAll(): void {
    if (this.isStopped) return;
    this.isHoldingAll = true;
    this.keepingReadingPlace(() => {
      for (const section of this.hosted) this.draw(section);
    });
  }

  /** Ends a drawAll: far-off sections leave again. */
  letFarSectionsGo(): void {
    this.isHoldingAll = false;
    this.update();
  }

  /** Settles once the code colouring and formulas of the sections drawn so far are done. */
  async decorated(): Promise<void> {
    await Promise.allSettled([...this.decorating]);
  }

  /** The section that holds a node of the page, by its place in the document. */
  sectionIndexOf(node: Node): number | undefined {
    const element = node instanceof Element ? node : node.parentElement;
    const section = element?.closest(`.${SECTION_CLASS}`);
    const index = this.hosted.findIndex((hosted) => hosted.element === section);
    return index === -1 ? undefined : index;
  }

  /** Whether a section is in the page, or only its placeholder. */
  isDrawn(index: number): boolean {
    return (this.hosted[index]?.drawing ?? 0) > 0;
  }

  /** A section's element, drawn or a placeholder. */
  elementOf(index: number): HTMLElement | undefined {
    return this.hosted[index]?.element;
  }

  /** The sanitized HTML of every section, for an export of the whole document. */
  wholeHtml(): string {
    return this.hosted.map((section) => section.source.html()).join('');
  }

  /** A section's sanitized HTML and its text, whether or not it is drawn. */
  contentOf(index: number): { readonly html: string; readonly text: string } {
    return { html: this.hosted[index]?.source.html() ?? '', text: this.documentModel().textOf(index) };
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
    const model = this.documentModel();
    for (const id of ids) {
      const index = model.sectionOfAnchor(id);
      if (index === undefined) continue;
      const anchor = this.sectionElement(index)?.querySelector<HTMLElement>(`[id="${CSS.escape(id)}"]`);
      if (anchor) return anchor;
    }
    return undefined;
  }

  get sectionCount(): number {
    return this.hosted.length;
  }

  /** A section's text in the pieces the page holds it in, whether or not it is drawn. */
  textPiecesOf(index: number): readonly string[] {
    return this.documentModel().textPiecesOf(index);
  }

  /** Draws a section, if it is not in the page, and gives its element. */
  drawSection(index: number): HTMLElement | undefined {
    return this.sectionElement(index);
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

  private documentModel(): DocumentModel {
    this.model ??= createDocumentModel(
      this.hosted.map((section) => section.source),
      this.parts.container.ownerDocument,
    );
    return this.model;
  }

  private sectionOfLine(line: number): HostedSection | undefined {
    const index = this.hosted.findIndex((section) => line < section.source.endLine);
    return this.hosted[index === -1 ? this.hosted.length - 1 : index];
  }

  /** Runs a change that moves heights, then scrolls so the reading place, or what replaced it, stays put. */
  private keepingReadingPlace(
    change: () => void,
    replacementOf: (section: HostedSection) => HostedSection | undefined = () => undefined,
  ): void {
    const place = this.anchorPlace();
    const topBefore = place ? this.topOf(place.section) : 0;
    change();
    this.showGuessedHeights();
    if (!place) return;
    const anchor = this.hosted.includes(place.section) ? place.section : replacementOf(place.section);
    if (!anchor) return;
    const shift = this.topOf(anchor) - topBefore;
    if (shift !== 0) this.parts.layout.scrollTo(topBefore + shift + place.offset);
  }

  /**
   * What stays still while heights change: the first drawn section on screen, which the reader is
   * looking at, or else the section at the top. A placeholder at the top would be a poor anchor,
   * as drawing it changes its height and moves the text below it.
   */
  private anchorPlace(): ReadingPlace | undefined {
    const { top, bottom } = this.parts.layout.visibleBand();
    let sectionTop = 0;
    for (const section of this.hosted) {
      const sectionBottom = sectionTop + this.heightOf(section);
      if (section.drawing > 0 && sectionBottom > top && sectionTop < bottom)
        return { section, offset: top - sectionTop };
      if (sectionTop >= bottom) break;
      sectionTop = sectionBottom;
    }
    return this.readingPlace();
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
    delete element.dataset.placeholder;
    element.style.removeProperty('height');
    element.innerHTML = section.source.html();
    section.elementCount = element.getElementsByTagName('*').length;
    const height = this.parts.layout.heightOf(element);
    if (section.height === undefined && height > 0) this.learnFrom(section, height);
    section.height = height;
    section.stopObserving = this.parts.layout.observeHeight(element, () => {
      if (section.drawing === drawing) this.keepingReadingPlace(() => this.remeasure(section));
    });
    const decorating = this.parts.decorate(element, () => section.drawing === drawing && !this.isStopped);
    this.decorating.add(decorating);
    void decorating.finally(() => this.decorating.delete(decorating));
  }

  private remeasure(section: HostedSection): void {
    section.height = this.parts.layout.heightOf(section.element);
  }

  private undraw(section: HostedSection): void {
    if (section.drawing === 0) return;
    section.stopObserving();
    this.remeasure(section);
    section.drawing = 0;
    makePlaceholder(section.element, section.source, this.heightOf(section));
  }

  private lineHeightGuess(): number {
    return this.measuredLines > 0 ? this.measuredHeight / this.measuredLines : FIRST_GUESS_LINE_HEIGHT_PX;
  }

  /** A section measured for the first time improves the guess for those never drawn. */
  private learnFrom(section: HostedSection, height: number): void {
    this.measuredLines += linesOf(section.source);
    this.measuredHeight += height;
    this.isGuessChanged = true;
  }

  /** Done once a change is over, so measuring the next section does not lay out every placeholder again. */
  private showGuessedHeights(): void {
    if (!this.isGuessChanged) return;
    this.isGuessChanged = false;
    for (const section of this.hosted) {
      if (section.height === undefined && section.drawing === 0) {
        section.element.style.height = `${String(this.heightOf(section))}px`;
      }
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
  makePlaceholder(element, section, linesOf(section) * FIRST_GUESS_LINE_HEIGHT_PX);
  return element;
}

/**
 * A placeholder holds only the light form of its section, the headings, visually hidden, so that
 * a screen reader moving by heading reaches every heading of the document. One without headings
 * is hidden from assistive technology altogether.
 */
function makePlaceholder(element: HTMLElement, section: RenderedSection, height: number): void {
  element.dataset.placeholder = '';
  element.style.height = `${String(height)}px`;
  if (section.headings.length === 0) {
    element.replaceChildren();
    element.setAttribute('aria-hidden', 'true');
    return;
  }
  element.removeAttribute('aria-hidden');
  element.replaceChildren(lightHeadingsOf(element.ownerDocument, section));
}

function lightHeadingsOf(document: Document, section: RenderedSection): HTMLElement {
  const holder = document.createElement('div');
  holder.className = LIGHT_HEADINGS_CLASS;
  for (const { id, level, text } of section.headings) {
    const heading = document.createElement(`h${String(level)}`);
    heading.id = id;
    heading.textContent = text;
    holder.append(heading);
  }
  return holder;
}

function sameKeysFromStart(old: readonly HostedSection[], sections: readonly RenderedSection[]): number {
  let count = 0;
  while (
    count < old.length &&
    count < sections.length &&
    old[count]?.source.contentKey === sections[count]?.contentKey
  ) {
    count += 1;
  }
  return count;
}

function sameKeysFromEnd(
  old: readonly HostedSection[],
  sections: readonly RenderedSection[],
  fromStart: number,
): number {
  let count = 0;
  const isSame = () => old.at(-1 - count)?.source.contentKey === sections.at(-1 - count)?.contentKey;
  while (count < old.length - fromStart && count < sections.length - fromStart && isSame()) count += 1;
  return count;
}

/** A kept section takes its new place in the document: its own line and those of its drawn blocks move. */
function moveLines(section: HostedSection, source: RenderedSection): void {
  const shift = source.firstLine - section.source.firstLine;
  section.source = source;
  section.element.dataset.mdxSourceLine = String(source.firstLine);
  if (shift === 0 || section.drawing === 0) return;
  for (const block of section.element.querySelectorAll<HTMLElement>('[data-mdx-source-line]')) {
    block.dataset.mdxSourceLine = String(Number(block.dataset.mdxSourceLine) + shift);
  }
}
