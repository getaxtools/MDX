<script lang="ts">
  import type { ReadingWidth, Typography } from '@mdx/core';
  import type { Translator } from '@mdx/i18n';
  import type { CodeHighlighter, OutlineEntry, RichBlockRenderer } from '@mdx/renderer';
  import ContextMenu from '../../components/ContextMenu.svelte';
  import { contextMenuPosition } from '../../components/ContextMenuItem';
  import type { ViewerCommand } from '../viewer/viewerCommands';
  import type { RenderedActiveDocument } from '../viewer/ViewerController';
  import FindBar from '../find/FindBar.svelte';
  import type { FindQuery } from '../find/findTextRanges';
  import { currentHeadingId } from '../outline/currentHeadingId';
  import type { HeadingRequest } from '../outline/HeadingRequest';
  import type { DocumentLink } from './DocumentLink';
  import PropertiesPanel from './PropertiesPanel.svelte';
  import type { PropertyFieldsState } from './PropertyEditing';
  import { renderedFormulaAt, type RenderedFormula } from './renderedFormulaAt';
  import { tick, untrack, type Snippet } from 'svelte';
  import { isProtectedNoteLocation, type DocumentLocation, type ExportFormat } from '@mdx/platform';
  import { standaloneDocumentHtml } from '../document-export/standaloneDocumentHtml';
  import type { ExportRequest, LinkedHeadingRequest, SourceRangeRequest } from '../viewer/ViewerController';
  import { keepSourceRangeOutlined } from './outlineSourceRange';
  import { keepHiddenCharactersMarked } from '../prompt-injection/hiddenCharacterMarkers';
  import { onNextPageInput } from './sections/onNextPageInput';
  import {
    clipboardHtmlOf,
    documentClipboardHtml,
    documentExportHtml,
    documentPlainText,
  } from './documentClipboardHtml';
  import { enhanceCodeBlocks } from './enhanceCodeBlocks';
  import { findLinkedHeading, linkedHeadingIds } from './findLinkedHeading';
  import { makeUnresolvedNoteLinksFocusable } from './unresolvedNoteLinks';
  import { revealHeading } from './scrollToHeading';
  import { showBlockedRemoteImages } from './showBlockedRemoteImages';
  import { headingIdInSourceView, scrollSourceLineToTop } from './sourceViewLines';
  import { SectionHost } from './sections/SectionHost';
  import { pageSectionLayout } from './sections/pageSectionLayout';
  import {
    selectedSectionContent,
    wholeDocumentCopy,
    type WholeDocumentCopy,
  } from './sections/wholeDocument';
  import { RunningRequests } from './RunningRequests';
  import {
    commandForDocumentMenuItem,
    documentContextMenuItems,
    type DocumentMenuItemId,
  } from './documentContextMenu';

  interface Props {
    document: RenderedActiveDocument | undefined;
    zoomPercent: number;
    readingWidth: ReadingWidth;
    typography?: Typography;
    translator: Translator;
    codeHighlighter?: CodeHighlighter | undefined;
    richBlocks?: RichBlockRenderer | undefined;
    findRequest?: number | undefined;
    findQuery?: FindQuery | undefined;
    /** Goes up each time the document should be copied as HTML; the value it starts with is ignored. */
    copyAsHtmlRequest?: number | undefined;
    /** Asks for an exported copy of the document; the request it starts with is ignored. */
    exportRequest?: ExportRequest | undefined;
    /** Goes up each time the document should be printed; the value it starts with is ignored. */
    printRequest?: number | undefined;
    /** Prints the window once the document has finished drawing. */
    onPrint?: () => void;
    /** A heading chosen in the outline; the request it starts with is ignored. */
    headingRequest?: HeadingRequest | undefined;
    /** A heading a link from another document points to; the request it starts with is ignored. */
    linkedHeadingRequest?: LinkedHeadingRequest | undefined;
    /** A range to outline in the source view, such as a prompt injection finding. */
    sourceRangeRequest?: SourceRangeRequest | undefined;
    /** Invisible and direction characters are drawn as labelled markers. */
    isShowingHiddenCharacters?: boolean;
    locale?: string;
    isSourceView?: boolean;
    onCloseFind?: () => void;
    onOpenLink: (link: DocumentLink) => void;
    onScroll?: (scrollRatio: number) => void;
    onCurrentHeadingChange?: (headingId: string | undefined) => void;
    onCommand?: (command: ViewerCommand) => void;
    /** Edit Formula on a rendered formula; the menu offers it only when this is given. */
    onEditFormula?: ((formula: RenderedFormula) => void) | undefined;
    /** Ctrl with the mouse wheel: true when it moved between files, false to zoom as before. */
    onMoveWithWheel?: (event: WheelEvent) => boolean;
    isOutlineVisible?: boolean;
    isFavourite?: boolean;
    canBeFavourite?: boolean;
    /** False for a preview beside the editor, which follows the editor instead of the tab's position. */
    shouldRestoreScroll?: boolean;
    /** Shown below the document, such as the notes linking to a note. */
    footer?: Snippet | undefined;
    /** Whether the properties fields take changes now; see `PropertyFieldsState`. */
    propertyFieldsState?: PropertyFieldsState;
    /** Copies the text of a code block or of Copy in the menu from the document it was shown for; rejects when it was not copied. */
    writeClipboardText?: (text: string, source: DocumentLocation) => Promise<void>;
  }

  const {
    document,
    zoomPercent,
    readingWidth,
    typography = 'github',
    translator,
    codeHighlighter,
    richBlocks,
    findRequest,
    findQuery,
    copyAsHtmlRequest,
    exportRequest,
    printRequest,
    onPrint = () => undefined,
    headingRequest,
    linkedHeadingRequest,
    sourceRangeRequest,
    isShowingHiddenCharacters = false,
    locale = 'en',
    isSourceView = false,
    onCloseFind = () => undefined,
    onOpenLink,
    onScroll = () => undefined,
    onCurrentHeadingChange = () => undefined,
    onCommand = () => undefined,
    onEditFormula,
    onMoveWithWheel = () => false,
    isOutlineVisible = true,
    isFavourite = false,
    canBeFavourite = true,
    shouldRestoreScroll = true,
    footer,
    propertyFieldsState = 'editable',
    writeClipboardText = (text: string) => globalThis.navigator.clipboard.writeText(text),
  }: Props = $props();

  const SCROLL_REPORT_DELAY_MS = 250;
  /** Printing and exporting go ahead after this long, even if a picture or a font is still loading. */
  const RENDERING_WAIT_LIMIT_MS = 5_000;
  let documentArea: HTMLElement | undefined = $state();
  let sectionsElement: HTMLElement | undefined = $state();
  let sectionHost: SectionHost | undefined = $state.raw();
  let restoredDocument: RenderedActiveDocument | undefined;
  /** A long document is shown in sections; a short one as one piece of HTML, as it always was. */
  const shownSections = $derived(isSourceView ? undefined : document?.sections);
  const hasWholeHtml = $derived(
    document !== undefined && !isSourceView && document.sections === undefined && document.html !== '',
  );
  let pendingScrollReport: ReturnType<typeof globalThis.setTimeout> | undefined;

  $effect(() => {
    const area = documentArea;
    if (!shouldRestoreScroll || !document || !area || document === restoredDocument) return;
    if (shownSections) return;
    restoredDocument = document;
    area.scrollTop = document.scrollRatio * Math.max(area.scrollHeight - area.clientHeight, 0);
  });

  $effect(() => {
    const area = documentArea;
    if (!area) return;
    // Registered by hand because a passive wheel listener cannot stop the page from scrolling.
    const routeCtrlWheel = (event: WheelEvent) => {
      if (!event.ctrlKey || event.deltaY === 0) return;
      event.preventDefault();
      if (!onMoveWithWheel(event)) onCommand({ kind: event.deltaY < 0 ? 'zoomIn' : 'zoomOut' });
    };
    area.addEventListener('wheel', routeCtrlWheel, { passive: false });
    return () => area.removeEventListener('wheel', routeCtrlWheel);
  });

  function reportScroll() {
    globalThis.clearTimeout(pendingScrollReport);
    pendingScrollReport = globalThis.setTimeout(() => {
      const area = documentArea;
      if (!area) return;
      onScroll(sectionHost ? sectionHost.lineAtTop() / lineCountOf(sectionHost) : scrollRatioOf(area));
      if (articleElement) onCurrentHeadingChange(headingAtTopOf(articleElement, area));
    }, SCROLL_REPORT_DELAY_MS);
  }

  function scrollRatioOf(area: HTMLElement): number {
    const scrollableHeight = area.scrollHeight - area.clientHeight;
    return scrollableHeight > 0 ? area.scrollTop / scrollableHeight : 0;
  }

  /** A document in sections keeps its place by source line, which stays right while heights are guesses. */
  function lineCountOf(host: SectionHost): number {
    return Math.max(host.lineCount, 1);
  }

  function headingAtTopOf(article: HTMLElement, area: HTMLElement): string | undefined {
    if (!isSourceView) return currentHeadingId(article, area) ?? sectionHost?.headingBeforeReadingPlace();
    const sourceView = article.querySelector('pre');
    return sourceView && document ? headingIdInSourceView(area, sourceView, document.outline) : undefined;
  }

  let handledHeadingRequest = untrack(() => headingRequest);

  $effect(() => {
    const request = headingRequest;
    if (request === undefined || request === handledHeadingRequest) return;
    handledHeadingRequest = request;
    goToHeading(request.entry);
  });

  let handledLinkedHeading = untrack(() => linkedHeadingRequest);

  $effect(() => {
    const request = linkedHeadingRequest;
    const article = articleElement;
    if (!request || request === handledLinkedHeading || !article) return;
    if (document?.canonicalKey !== request.canonicalKey || isSourceView) return;
    if (!hasWholeHtml && !sectionHost) return;
    handledLinkedHeading = request;
    const heading = linkedHeadingIn(article, request.fragment);
    if (heading) revealHeading(heading);
  });

  $effect(() => {
    const article = articleElement;
    if (!document?.html || !hasWholeHtml || !article) return;
    makeUnresolvedNoteLinksFocusable(article);
  });

  $effect(() => {
    const article = articleElement;
    if (!document || !article || !isShowingHiddenCharacters) return;
    return keepHiddenCharactersMarked(article);
  });

  let scrolledSourceRange = untrack(() => sourceRangeRequest?.number);

  $effect(() => {
    const request = sourceRangeRequest;
    const area = documentArea;
    const sourceView = isSourceView ? articleElement?.querySelector('pre') : undefined;
    if (!request || !area || !sourceView || document?.canonicalKey !== request.canonicalKey) return;
    if (request.number !== scrolledSourceRange) {
      scrolledSourceRange = request.number;
      untrack(() => scrollSourceLineToTop(area, sourceView, request.line));
    }
    return keepSourceRangeOutlined(sourceView, request);
  });

  function goToHeading(entry: OutlineEntry) {
    const area = documentArea;
    const article = articleElement;
    if (!area || !article) return;
    if (isSourceView) {
      const sourceView = article.querySelector('pre');
      if (sourceView) scrollSourceLineToTop(area, sourceView, entry.line);
      return;
    }
    sectionHost?.drawAnchor([entry.id]);
    const heading = article.ownerDocument.getElementById(entry.id);
    if (heading && article.contains(heading)) revealHeading(heading);
  }

  /** In a document shown in sections, the heading's section is drawn first. */
  function linkedHeadingIn(article: HTMLElement, fragment: string): HTMLElement | undefined {
    sectionHost?.drawAnchor(linkedHeadingIds(fragment));
    return findLinkedHeading(article, fragment);
  }

  $effect(() => {
    const article = articleElement;
    if (!document || !article || (isSourceView ? !document.source : !hasWholeHtml)) return;
    const source = document;
    let isStillShown = true;
    pendingCodeBlocks = enhanceCodeBlocks(article, {
      highlighter: codeHighlighter,
      translator,
      isStillShown: () => isStillShown,
      writeClipboard: (text) => writeClipboardText(text, source),
    });
    return () => (isStillShown = false);
  });

  $effect(() => {
    const article = articleElement;
    if (!document?.html || !hasWholeHtml || !article) return;
    showBlockedRemoteImages(article, translator);
  });

  $effect(() => {
    const article = articleElement;
    if (!document?.html || !hasWholeHtml || !article || !richBlocks) return;
    let isStillShown = true;
    pendingRichBlocks = richBlocks.renderInto(article, { isStillShown: () => isStillShown });
    return () => (isStillShown = false);
  });

  /** The host lives as long as the document is shown; a re-render of it only replaces sections. */
  const shownDocumentKey = $derived(shownSections ? document?.canonicalKey : undefined);

  $effect(() => {
    const container = sectionsElement;
    const area = documentArea;
    const documentKey = shownDocumentKey;
    const sections = untrack(() => shownSections);
    if (!container || !area || !sections || documentKey === undefined) return;
    const host = untrack(
      () =>
        new SectionHost({
          container,
          sections,
          layout: pageSectionLayout(container, area),
          decorate: decorateSection,
        }),
    );
    let pendingUpdate: number | undefined;
    const updateOnNextFrame = () => {
      pendingUpdate ??= globalThis.requestAnimationFrame(() => {
        pendingUpdate = undefined;
        host.update();
      });
    };
    area.addEventListener('scroll', updateOnNextFrame, { passive: true });
    sectionHost = host;
    // Drawing reads props such as the translator; only a new document or container makes a new host.
    untrack(() => {
      if (shouldRestoreScroll && document && document !== restoredDocument) {
        restoredDocument = document;
        host.scrollToLine(document.scrollRatio * host.lineCount);
      }
      host.start();
    });
    return () => {
      sectionHost = undefined;
      host.stop();
      area.removeEventListener('scroll', updateOnNextFrame);
      if (pendingUpdate !== undefined) globalThis.cancelAnimationFrame(pendingUpdate);
    };
  });

  $effect(() => {
    const sections = shownSections;
    const host = sectionHost;
    if (sections && host && host.sections !== sections) untrack(() => host.replaceSections(sections));
  });

  /** What a document drawn whole gets once it is in the page, for each section as it is drawn. */
  function decorateSection(section: HTMLElement, isStillDrawn: () => boolean): Promise<unknown> {
    const source = untrack(() => document);
    if (!source) return Promise.resolve();
    const codeBlocks = enhanceCodeBlocks(section, {
      highlighter: codeHighlighter,
      translator,
      isStillShown: isStillDrawn,
      writeClipboard: (text) => writeClipboardText(text, source),
    });
    showBlockedRemoteImages(section, translator);
    const formulas = richBlocks?.renderInto(section, { isStillShown: isStillDrawn });
    makeUnresolvedNoteLinksFocusable(section);
    return Promise.allSettled([codeBlocks, formulas]);
  }

  /** For a document in sections, the whole of it built off screen; for one drawn whole, the page. */
  async function exportableDocument(article: HTMLElement): Promise<WholeDocumentCopy> {
    if (!sectionHost) return { element: article, remove: () => undefined };
    return wholeDocumentCopy({
      article,
      html: sectionHost.wholeHtml(),
      decorate: (element) => decorateSection(element, () => true),
    });
  }

  let stopAwaitingInputAfterPrint: () => void = () => undefined;

  function letPrintedSectionsGo() {
    stopAwaitingInputAfterPrint();
    sectionHost?.letFarSectionsGo();
  }

  /** Printing shows every section, then the far-off ones leave the page again. */
  $effect(() => {
    const drawAll = () => sectionHost?.drawAll();
    globalThis.addEventListener('beforeprint', drawAll);
    globalThis.addEventListener('afterprint', letPrintedSectionsGo);
    return () => {
      stopAwaitingInputAfterPrint();
      globalThis.removeEventListener('beforeprint', drawAll);
      globalThis.removeEventListener('afterprint', letPrintedSectionsGo);
    };
  });

  /** A request waits for drawing; by then another document may be shown, and the request is dropped. */
  function isStillShowing(shown: RenderedActiveDocument): boolean {
    return document?.canonicalKey === shown.canonicalKey;
  }

  let latestPrint = 0;

  async function printWhenDrawn(): Promise<void> {
    const shown = document;
    if (!shown) return;
    const thisPrint = ++latestPrint;
    stopAwaitingInputAfterPrint();
    sectionHost?.drawAll();
    await sectionHost?.decorated();
    await renderingSettled();
    // A newer request prints instead: only the last one may print and later let the sections go.
    if (thisPrint !== latestPrint || !isStillShowing(shown)) return;
    onPrint();
    // A print that never starts, with no dialog, sends no afterprint. A dialog keeps input from the
    // page, so input that reaches the page means no print is still waiting to read it.
    stopAwaitingInputAfterPrint = onNextPageInput(globalThis, letPrintedSectionsGo);
  }

  /** A selection that reaches across placeholders is copied from the document, not only the page. */
  function handleCopy(event: ClipboardEvent) {
    const content = sectionHost ? selectedSectionContent(sectionHost, globalThis.getSelection()) : undefined;
    if (!content || !event.clipboardData) return;
    event.preventDefault();
    event.clipboardData.setData('text/plain', content.text);
    event.clipboardData.setData('text/html', clipboardHtmlOf(content.html, globalThis.document));
  }

  let handledCopyRequest = untrack(() => copyAsHtmlRequest);
  let handledExportRequest = untrack(() => exportRequest);
  let handledPrintRequest = untrack(() => printRequest);
  /** The latest highlighting and typesetting, which printing and exporting wait for. */
  let pendingCodeBlocks: Promise<unknown> = Promise.resolve();
  let pendingRichBlocks: Promise<unknown> = Promise.resolve();

  /**
   * Waits until the shown document has drawn: the new HTML is in place, code is highlighted, math is
   * typeset, fonts are loaded and pictures are decoded. A picture that fails to load does not hold it up,
   * and the wait ends after a few seconds whatever is still loading.
   */
  async function renderingSettled(): Promise<void> {
    let stopWaiting: ReturnType<typeof globalThis.setTimeout> | undefined;
    const waitLimit = new Promise<void>((resolve) => {
      stopWaiting = globalThis.setTimeout(resolve, RENDERING_WAIT_LIMIT_MS);
    });
    await Promise.race([renderingDrawn(), waitLimit]);
    globalThis.clearTimeout(stopWaiting);
  }

  async function renderingDrawn(): Promise<void> {
    await tick();
    await Promise.allSettled([pendingCodeBlocks, pendingRichBlocks]);
    // Some engines, and the test DOM, lack the font and decode APIs; waiting then simply ends.
    await Promise.resolve()
      .then(() => globalThis.document.fonts.ready)
      .catch(() => undefined);
    const pictures = [...(articleElement?.querySelectorAll('img') ?? [])];
    await Promise.all(
      pictures.map((picture) =>
        Promise.resolve()
          .then(() => picture.decode())
          .catch(() => undefined),
      ),
    );
  }

  $effect(() => {
    const request = printRequest;
    if (request === undefined || request === handledPrintRequest) return;
    handledPrintRequest = request;
    void printWhenDrawn();
  });

  $effect(() => {
    const request = exportRequest;
    if (request === undefined || request === handledExportRequest) return;
    handledExportRequest = request;
    const shown = untrack(() => document);
    if (!shown) return;
    void renderingSettled().then(() => exportDocument(shown, request.format));
  });

  const runningCopies = new RunningRequests();

  /** What a whole copy is made of; a document rendered again is new content, to be copied anew. */
  function copiedContent(shown: RenderedActiveDocument): object {
    return sectionHost?.sections ?? shown;
  }

  async function exportDocument(shown: RenderedActiveDocument, format: ExportFormat) {
    const article = articleElement;
    if (!article || !isStillShowing(shown)) return;
    await runningCopies.runUnlessRunning(copiedContent(shown), `export ${format}`, () =>
      writeExport(article, shown, format),
    );
  }

  async function writeExport(article: HTMLElement, shown: RenderedActiveDocument, format: ExportFormat) {
    const { fileName } = shown;
    const exported = await exportableDocument(article);
    try {
      if (!isStillShowing(shown)) return;
      const contents =
        format === 'html'
          ? standaloneDocumentHtml({
              title: fileName,
              locale,
              typography,
              bodyHtml: documentExportHtml(exported.element),
            })
          : documentPlainText(exported.element);
      onCommand({ kind: 'saveExport', format, contents });
    } finally {
      exported.remove();
    }
  }

  $effect(() => {
    const request = copyAsHtmlRequest;
    if (request === undefined || request === handledCopyRequest) return;
    handledCopyRequest = request;
    void copyAsHtml();
  });

  async function copyAsHtml() {
    const article = articleElement;
    const shown = document;
    if (!article || !shown || isSourceView || isProtectedNoteLocation(shown)) return;
    const selection = globalThis.getSelection();
    const acrossSections = sectionHost ? selectedSectionContent(sectionHost, selection) : undefined;
    if (acrossSections) {
      onCommand({ kind: 'copyHtml', html: clipboardHtmlOf(acrossSections.html, article.ownerDocument) });
      return;
    }
    const hasSelection =
      selection !== null && !selection.isCollapsed && article.contains(selection.anchorNode);
    if (hasSelection) {
      onCommand({ kind: 'copyHtml', html: documentClipboardHtml(article, selection) });
      return;
    }
    await runningCopies.runUnlessRunning(copiedContent(shown), 'copy as html', () =>
      copyWholeDocumentAsHtml(article, shown),
    );
  }

  async function copyWholeDocumentAsHtml(article: HTMLElement, shown: RenderedActiveDocument) {
    const copied = await exportableDocument(article);
    try {
      if (isStillShowing(shown)) {
        onCommand({ kind: 'copyHtml', html: documentClipboardHtml(copied.element, null) });
      }
    } finally {
      copied.remove();
    }
  }

  const PERCENT = 100;
  const READING_MEASURES: Readonly<Record<ReadingWidth, string>> = {
    narrow: '60ch',
    medium: '72ch',
    wide: '96ch',
    full: 'none',
  };

  let articleElement: HTMLElement | undefined = $state();
  let menuRequest:
    | {
        readonly x: number;
        readonly y: number;
        readonly selectedText: string;
        readonly source: DocumentLocation | undefined;
        readonly formula: RenderedFormula | undefined;
      }
    | undefined = $state();

  const menuItems = $derived(
    documentContextMenuItems(
      {
        hasSelection: Boolean(menuRequest?.selectedText),
        isSourceView,
        isOutlineVisible,
        isFavourite,
        canBeFavourite,
        isOnFormula: onEditFormula !== undefined && menuRequest?.formula !== undefined,
      },
      translator,
    ),
  );

  function openMenu(event: MouseEvent) {
    event.preventDefault();
    menuRequest = {
      ...contextMenuPosition(event),
      selectedText: globalThis.getSelection()?.toString() ?? '',
      source: document,
      formula: isSourceView ? undefined : renderedFormulaAt(event.target, articleElement),
    };
  }

  function copyAsHtmlFromMenu() {
    if (document && isProtectedNoteLocation(document)) onCommand({ kind: 'copyAsHtml' });
    else void copyAsHtml();
  }

  function chooseMenuItem(itemId: DocumentMenuItemId) {
    if (itemId === 'editFormula') {
      editMenuFormula();
      return;
    }
    const command = commandForDocumentMenuItem(itemId);
    if (command) onCommand(command);
    if (itemId === 'copyAsHtml') copyAsHtmlFromMenu();
    if (itemId === 'copy') copyMenuSelection();
    if (itemId === 'selectAll' && articleElement)
      globalThis.getSelection()?.selectAllChildren(articleElement);
  }

  function copyMenuSelection() {
    if (!menuRequest?.selectedText || !menuRequest.source) return;
    writeClipboardText(menuRequest.selectedText, menuRequest.source).catch(() => undefined);
  }

  function editMenuFormula() {
    if (menuRequest?.formula) onEditFormula?.(menuRequest.formula);
  }

  function handleClick(event: MouseEvent) {
    if (!(event.target instanceof Element)) return;
    if (openUnresolvedNoteLink(event.target)) return;
    const link = event.target.closest('a');
    if (!link) return;
    // The webview must never navigate away from the app, so every link is handled here.
    event.preventDefault();
    if (link.dataset.mdxLink === 'anchor') {
      const heading = articleElement ? linkedHeadingIn(articleElement, link.hash.slice(1)) : undefined;
      if (heading) revealHeading(heading);
      return;
    }
    const kind = link.dataset.mdxLink;
    const href = link.getAttribute('href');
    if (href && (kind === 'document' || kind === 'external')) onOpenLink({ kind, href });
  }
  /** A wiki-link to a note that does not exist yet offers to create it. */
  function openUnresolvedNoteLink(target: Element): boolean {
    const unresolved = target.closest<HTMLElement>('.wiki-link-unresolved');
    if (!unresolved) return false;
    onOpenLink({ kind: 'unresolvedNote', href: unresolved.title });
    return true;
  }

  function handleKeydown(event: KeyboardEvent) {
    if (event.key !== 'Enter' || !(event.target instanceof Element)) return;
    if (openUnresolvedNoteLink(event.target)) event.preventDefault();
  }

  /** A protected note's text and pictures leave the window only through the copy warnings. */
  function refuseProtectedDrag(event: DragEvent) {
    if (document && isProtectedNoteLocation(document)) event.preventDefault();
  }
</script>

<!-- Focusable so keyboard users can scroll a document that has no links or other controls. -->
<!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
<main
  bind:this={documentArea}
  class="document-area"
  tabindex="0"
  style:--reading-measure={READING_MEASURES[readingWidth]}
  onscroll={reportScroll}
  ondragstart={refuseProtectedDrag}
>
  {#if document && findRequest !== undefined}
    <FindBar
      searchRoot={articleElement}
      sections={isSourceView ? undefined : sectionHost}
      contentKey={isSourceView || document.sections ? document.source : document.html}
      focusRequest={findRequest}
      initialQuery={findQuery}
      {translator}
      onClose={onCloseFind}
    />
  {/if}
  {#if document?.frontMatter !== undefined}
    <PropertiesPanel
      frontMatter={document.frontMatter}
      canonicalKey={document.canonicalKey}
      editability={document.propertiesEditability}
      fieldsState={propertyFieldsState}
      {translator}
      {onCommand}
    />
  {/if}
  {#if document}
    <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
    <article
      bind:this={articleElement}
      class="rendered-document"
      data-typography={typography}
      aria-label={document.fileName}
      style:zoom={zoomPercent / PERCENT}
      onclick={handleClick}
      onkeydown={handleKeydown}
      oncontextmenu={openMenu}
      oncopy={handleCopy}
    >
      {#if isSourceView}
        <pre class="source-view"><code class="language-markdown">{document.source}</code></pre>
      {:else if document.sections}
        <div class="document-sections" bind:this={sectionsElement}></div>
      {:else}
        <!-- eslint-disable-next-line svelte/no-at-html-tags -->
        {@html document.html}
      {/if}
    </article>
    <!-- eslint-disable-next-line @typescript-eslint/no-confusing-void-expression -- rendering a snippet is not a value -->
    {@render footer?.()}
  {:else}
    <p class="empty-state">{translator.translate('document.emptyState')}</p>
  {/if}
</main>
{#if menuRequest}
  <ContextMenu
    label={translator.translate('document.contextMenu.label')}
    items={menuItems}
    position={menuRequest}
    onChoose={chooseMenuItem}
    onClose={() => (menuRequest = undefined)}
  />
{/if}

<style>
  .document-area {
    overflow-y: auto;
    background: var(--color-background);
  }

  .empty-state {
    margin: var(--space-8) auto;
    max-width: var(--reading-measure);
    padding: 0 var(--space-6);
    color: var(--color-text-secondary);
    text-align: center;
  }
</style>
