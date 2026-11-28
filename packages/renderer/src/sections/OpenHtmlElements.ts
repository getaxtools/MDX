const HTML_WHITESPACE = new Set(['\t', '\n', '\f', '\r', ' ']);
const VOID_ELEMENTS = new Set([
  'area',
  'base',
  'basefont',
  'bgsound',
  'br',
  'col',
  'embed',
  'frame',
  'hr',
  'image',
  'img',
  'input',
  'keygen',
  'link',
  'meta',
  'param',
  'source',
  'track',
  'wbr',
]);
const RAW_TEXT_ELEMENTS = new Set([
  'iframe',
  'noembed',
  'noframes',
  'script',
  'style',
  'textarea',
  'title',
  'xmp',
]);
/** After these the browser reads the rest of the document in a way this reader does not follow. */
const UNENDING_ELEMENTS = new Set(['frameset', 'plaintext', 'select']);
const FOREIGN_ROOTS = new Set(['math', 'svg']);
/** Inside SVG or MathML these let HTML in or close the foreign element early. */
const FOREIGN_CONTENT_EXITS = new Set([
  'annotation-xml',
  'b',
  'big',
  'blockquote',
  'body',
  'br',
  'center',
  'code',
  'dd',
  'desc',
  'div',
  'dl',
  'dt',
  'em',
  'embed',
  'font',
  'foreignobject',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'head',
  'hr',
  'i',
  'img',
  'li',
  'listing',
  'menu',
  'meta',
  'mi',
  'mn',
  'mo',
  'ms',
  'mtext',
  'nobr',
  'ol',
  'p',
  'pre',
  'ruby',
  's',
  'small',
  'span',
  'strike',
  'strong',
  'sub',
  'sup',
  'table',
  'title',
  'tt',
  'u',
  'ul',
  'var',
]);
const COMMENT_START = '<!--';
const COMMENT_END = /--!?>/g;

interface OpenElement {
  readonly name: string;
  readonly block: number;
}

interface RawTag {
  readonly name: string;
  readonly isSelfClosing: boolean;
  /** The offset just after the tag's `>`. */
  readonly end: number;
}

/**
 * The raw HTML elements a document has left open so far, read the way a browser tokenizes them.
 * Where the reader cannot be sure an element was closed it takes it as still open, which only keeps
 * more blocks in one section. Each piece of HTML is read in one pass.
 *
 * Each piece names the Markdown block that holds it. An end tag closes only an element opened in
 * the same block: the browser ignores, or closes and later reopens, an element whose end tag sits
 * in another block, such as a table cell.
 */
export class OpenHtmlElements {
  private readonly elements: OpenElement[] = [];
  private block = 0;
  private foreignRootIndex: number | undefined;
  private rawTextElement: string | undefined;
  private isUnending = false;

  get isAnyOpen(): boolean {
    return this.isUnending || this.elements.length > 0;
  }

  read(html: string, block: number): void {
    this.block = block;
    let position = 0;
    while (!this.isUnending && position < html.length) position = this.readFrom(html, position);
  }

  private readFrom(html: string, position: number): number {
    if (this.rawTextElement !== undefined) return this.readRawText(html, position, this.rawTextElement);
    const start = html.indexOf('<', position);
    return start === -1 ? html.length : this.readMarkup(html, start);
  }

  private readMarkup(html: string, start: number): number {
    if (html.startsWith(COMMENT_START, start)) {
      return this.endOrUnending(html, commentEnd(html, start + COMMENT_START.length));
    }
    const next = html.charAt(start + 1);
    if (next === '!' || next === '?') return this.endOrUnending(html, this.declarationEnd(html, start));
    if (next === '/') return this.readEndTag(html, start + 2);
    if (isAsciiLetter(next)) return this.readStartTag(html, start + 1);
    return start + 1;
  }

  private declarationEnd(html: string, start: number): number | undefined {
    const isCdata = this.foreignRootIndex !== undefined && html.startsWith('<![CDATA[', start);
    return isCdata ? endAfter(html, ']]>', start) : endAfter(html, '>', start);
  }

  private readStartTag(html: string, nameStart: number): number {
    const tag = readTag(html, nameStart);
    if (!tag) return this.stopReading(html);
    if (this.foreignRootIndex === undefined) this.openHtml(tag);
    else this.openForeign(tag);
    return tag.end;
  }

  private readEndTag(html: string, nameStart: number): number {
    const first = html.charAt(nameStart);
    if (first === '>') return nameStart + 1;
    if (!isAsciiLetter(first)) return this.endOrUnending(html, endAfter(html, '>', nameStart));
    const tag = readTag(html, nameStart);
    if (!tag) return this.stopReading(html);
    this.close(tag.name);
    return tag.end;
  }

  private readRawText(html: string, position: number, name: string): number {
    const endTagStart = rawTextEndTagStart(html, position, name);
    // A comment opener inside a script changes where the script ends; that is not followed here.
    const hasScriptComment = name === 'script' && html.slice(position, endTagStart).includes(COMMENT_START);
    if (hasScriptComment) return this.stopReading(html);
    if (endTagStart === undefined) return html.length;
    this.rawTextElement = undefined;
    return this.readEndTag(html, endTagStart + 2);
  }

  private openHtml(tag: RawTag): void {
    if (UNENDING_ELEMENTS.has(tag.name)) {
      this.isUnending = true;
      return;
    }
    if (VOID_ELEMENTS.has(tag.name)) return;
    if (FOREIGN_ROOTS.has(tag.name)) {
      if (!tag.isSelfClosing) this.foreignRootIndex = this.elements.length;
      if (!tag.isSelfClosing) this.open(tag.name);
      return;
    }
    this.open(tag.name);
    if (RAW_TEXT_ELEMENTS.has(tag.name)) this.rawTextElement = tag.name;
  }

  private openForeign(tag: RawTag): void {
    if (FOREIGN_CONTENT_EXITS.has(tag.name)) this.isUnending = true;
    else if (!tag.isSelfClosing) this.open(tag.name);
  }

  private open(name: string): void {
    this.elements.push({ name, block: this.block });
  }

  private close(name: string): void {
    if (this.foreignRootIndex === undefined) {
      const innermost = this.elements.at(-1);
      if (innermost?.name === name && innermost.block === this.block) this.elements.pop();
      return;
    }
    const index = this.elements.findLastIndex((element) => element.name === name);
    if (index < this.foreignRootIndex || this.elements[index]?.block !== this.block) {
      this.isUnending = true;
      return;
    }
    this.elements.length = index;
    if (index === this.foreignRootIndex) this.foreignRootIndex = undefined;
  }

  private endOrUnending(html: string, end: number | undefined): number {
    return end ?? this.stopReading(html);
  }

  private stopReading(html: string): number {
    this.isUnending = true;
    return html.length;
  }
}

/** Reads a tag from its name to the `>` that is not inside a quoted attribute value. */
function readTag(html: string, nameStart: number): RawTag | undefined {
  let position = nameStart;
  while (position < html.length && !endsTagName(html.charAt(position))) position += 1;
  const name = asciiLowerCase(html.slice(nameStart, position));
  const tagEnd = tagEndFrom(html, position);
  return tagEnd && { name, ...tagEnd };
}

function tagEndFrom(html: string, start: number): Omit<RawTag, 'name'> | undefined {
  let position = start;
  while (position < html.length) {
    const character = html.charAt(position);
    if (character === '>') return { end: position + 1, isSelfClosing: false };
    if (character === '/' && html.charAt(position + 1) === '>')
      return { end: position + 2, isSelfClosing: true };
    position =
      character === '/' || HTML_WHITESPACE.has(character) ? position + 1 : attributeEnd(html, position);
  }
  return undefined;
}

function attributeEnd(html: string, nameStart: number): number {
  let position = nameStart + 1;
  while (position < html.length && !endsTagName(html.charAt(position)) && html.charAt(position) !== '=') {
    position += 1;
  }
  position = afterWhitespace(html, position);
  if (html.charAt(position) !== '=') return position;
  position = afterWhitespace(html, position + 1);
  const quote = html.charAt(position);
  if (quote === '"' || quote === "'") {
    const closingQuote = html.indexOf(quote, position + 1);
    return closingQuote === -1 ? html.length : closingQuote + 1;
  }
  while (position < html.length && !endsUnquotedValue(html.charAt(position))) position += 1;
  return position;
}

function rawTextEndTagStart(html: string, from: number, name: string): number | undefined {
  for (let index = html.indexOf('</', from); index !== -1; index = html.indexOf('</', index + 2)) {
    const nameEnd = index + 2 + name.length;
    const isEndTag =
      asciiLowerCase(html.slice(index + 2, nameEnd)) === name && endsTagName(html.charAt(nameEnd));
    if (isEndTag) return index;
  }
  return undefined;
}

function commentEnd(html: string, contentStart: number): number | undefined {
  if (html.startsWith('>', contentStart)) return contentStart + 1;
  if (html.startsWith('->', contentStart)) return contentStart + 2;
  COMMENT_END.lastIndex = contentStart;
  const end = COMMENT_END.exec(html);
  return end ? end.index + end[0].length : undefined;
}

function endAfter(html: string, marker: string, from: number): number | undefined {
  const index = html.indexOf(marker, from);
  return index === -1 ? undefined : index + marker.length;
}

function afterWhitespace(html: string, start: number): number {
  let position = start;
  while (HTML_WHITESPACE.has(html.charAt(position))) position += 1;
  return position;
}

function endsTagName(character: string): boolean {
  return character === '/' || character === '>' || HTML_WHITESPACE.has(character);
}

function endsUnquotedValue(character: string): boolean {
  return character === '>' || HTML_WHITESPACE.has(character);
}

function isAsciiLetter(character: string): boolean {
  return /^[a-z]$/i.test(character);
}

/** Browsers lowercase only ASCII letters in tag names; `toLowerCase` would also fold signs such as K. */
function asciiLowerCase(text: string): string {
  return text.replace(/[A-Z]+/g, (letters) => letters.toLowerCase());
}
