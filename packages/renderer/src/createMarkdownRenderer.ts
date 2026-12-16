import MarkdownIt, { type MarkdownIt as MarkdownParser } from 'markdown-it';
import abbreviations from 'markdown-it-abbr';
import definitionLists from 'markdown-it-deflist';
import emoji from 'markdown-it-emoji/lib/bare.mjs';
import emojiByName from 'markdown-it-emoji/lib/data/full.mjs';
import marks from 'markdown-it-mark';
import subscripts from 'markdown-it-sub';
import superscripts from 'markdown-it-sup';
import { splitFrontMatter } from './front-matter/splitFrontMatter';
import {
  headingAnchorsPlugin,
  type OutlineEntry,
  type OutlineEnvironment,
} from './plugins/headingAnchorsPlugin';
import { alertsPlugin, ENGLISH_ALERT_TITLES, type AlertTitles } from './plugins/alertsPlugin';
import { wikiLinksPlugin, type NotesEnvironment, type NotesRendering } from './plugins/wikiLinksPlugin';
import { footnotesPlugin } from './plugins/footnotesPlugin';
import { mathPlugin } from './plugins/mathPlugin';
import { sourceLinesPlugin, type SourceLinesEnvironment } from './plugins/sourceLinesPlugin';
import { taskListPlugin } from './plugins/taskListPlugin';
import {
  specStructurePlugin,
  type SpecStructureEnvironment,
  type SpecStructureRendering,
} from './plugins/specStructurePlugin';
import { specCrossLinksPlugin } from './plugins/specCrossLinksPlugin';
import { createSectionedDocument, type SectionedDocument } from './sections/createSectionedDocument';
import {
  createCountingHtmlSanitizer,
  type BrowserWindow,
  type CountingHtmlSanitizer,
  type ResourceUrlResolver,
} from './sanitize/createHtmlSanitizer';

export interface RenderedDocument {
  readonly html: string;
  readonly outline: readonly OutlineEntry[];
  readonly frontMatter?: string;
  /** Images held back because the document may not load them from the web. */
  readonly blockedImageCount: number;
}

export interface MarkdownRendererOptions {
  readonly window: BrowserWindow;
  readonly resolveResourceUrl?: ResourceUrlResolver;
  /** Titles of GitHub alerts such as `[!NOTE]`, in the language of the app. */
  readonly alertTitles?: AlertTitles;
  /** Wiki-links and tags, for documents of a Notes workspace. */
  readonly notes?: NotesRendering;
}

export interface RenderOptions {
  /** Resolves relative image references for this document; replaces the renderer-wide resolver. */
  readonly resolveResourceUrl?: ResourceUrlResolver;
  /** Marks blocks with the source line they start on, so a preview can scroll with the editor. */
  readonly includeSourceLines?: boolean;
  /** Wiki-links and tags for this note; replaces the renderer-wide resolution. */
  readonly notes?: NotesRendering;
  /** Marks requirements, scenarios and delta sections, for the documents of a spec project. */
  readonly specStructure?: SpecStructureRendering;
  /** The reader allowed this document to load images from the web, so their addresses are resolved. */
  readonly loadRemoteImages?: boolean;
}

export interface MarkdownRenderer {
  render(source: string, options?: RenderOptions): RenderedDocument;
  /**
   * The same rendering in sections of about `sectionLength` characters of source, each sanitized
   * when its HTML is first asked for; joined in order they give the HTML of `render`.
   */
  renderSections(source: string, sectionLength: number, options?: RenderOptions): SectionedDocument;
  /** The headings of a text, without rendering or sanitizing it, for an outline that follows typing. */
  outlineOf(source: string): readonly OutlineEntry[];
}

export function createMarkdownRenderer({
  window,
  resolveResourceUrl,
  alertTitles = ENGLISH_ALERT_TITLES,
  notes,
}: MarkdownRendererOptions): MarkdownRenderer {
  const markdown = createMarkdownParser(alertTitles).use(wikiLinksPlugin, notes);
  const parse = createDocumentParser({
    markdown,
    sanitizeHtml: createCountingHtmlSanitizer(window),
    resolveResourceUrl,
  });

  return {
    render(source, options = {}) {
      const { frontMatter, environment, tokens, sanitize } = parse(source, options);
      const rawHtml = markdown.renderer.render(tokens, markdown.options, environment);
      const { html, blockedImageCount } = sanitize(rawHtml);
      return frontMatter === undefined
        ? { html, outline: environment.outline, blockedImageCount }
        : { html, outline: environment.outline, frontMatter, blockedImageCount };
    },
    renderSections(source, sectionLength, options = {}) {
      const { frontMatter, body, environment, tokens, sanitize } = parse(source, options);
      return createSectionedDocument({
        markdown,
        parsed: { body, tokens, environment, frontMatter },
        sectionLength,
        sanitize,
      });
    },
    outlineOf(source) {
      const { body } = splitFrontMatter(source);
      const environment = outlineEnvironmentFor(source, body);
      markdown.parse(body, environment);
      return environment.outline;
    },
  };
}

type CountedOutlineEnvironment = OutlineEnvironment & { outlineLineOffset: number };

type RenderEnvironment = CountedOutlineEnvironment &
  SourceLinesEnvironment &
  NotesEnvironment &
  SpecStructureEnvironment;

interface DocumentParserParts {
  readonly markdown: MarkdownParser;
  readonly sanitizeHtml: CountingHtmlSanitizer;
  readonly resolveResourceUrl: ResourceUrlResolver | undefined;
}

/** Parses a document once, with the sanitizing that its HTML, whole or in sections, goes through. */
function createDocumentParser({ markdown, sanitizeHtml, resolveResourceUrl }: DocumentParserParts) {
  return (source: string, options: RenderOptions) => {
    const { frontMatter, body } = splitFrontMatter(source);
    const environment: RenderEnvironment = outlineEnvironmentFor(source, body);
    if (options.notes) environment.notes = options.notes;
    if (options.specStructure) environment.specStructure = options.specStructure;
    const shouldKeepSourceLines = options.includeSourceLines === true;
    if (shouldKeepSourceLines) environment.sourceLineOffset = environment.outlineLineOffset;
    const tokens = markdown.parse(body, environment);
    const sanitize = (html: string, continuesBody = false) =>
      sanitizeHtml(html, options.resolveResourceUrl ?? resolveResourceUrl, {
        keepSourceLines: shouldKeepSourceLines,
        continuesBody,
        loadRemoteImages: options.loadRemoteImages,
      });
    return { frontMatter, body, environment, tokens, sanitize };
  };
}

export function createMarkdownParser(alertTitles: AlertTitles): MarkdownParser {
  return (
    new MarkdownIt({ html: true, linkify: true, typographer: false })
      .use(footnotesPlugin)
      .use(definitionLists)
      .use(abbreviations)
      .use(subscripts)
      .use(superscripts)
      .use(marks)
      // Emoticons such as :) stay as typed; GitHub converts only :shortcodes:.
      .use(emoji, { defs: emojiByName, shortcuts: {}, enabled: [] })
      .use(alertsPlugin, alertTitles)
      .use(taskListPlugin)
      .use(mathPlugin)
      .use(headingAnchorsPlugin)
      .use(specStructurePlugin)
      .use(specCrossLinksPlugin)
      .use(sourceLinesPlugin)
  );
}

/** Lines of the hidden front matter are counted, so outline lines match the full document. */
function outlineEnvironmentFor(source: string, body: string): CountedOutlineEnvironment {
  return { outline: [], outlineLineOffset: lineCountOf(source) - lineCountOf(body) };
}

function lineCountOf(text: string): number {
  return text.split(/\r?\n/).length;
}
