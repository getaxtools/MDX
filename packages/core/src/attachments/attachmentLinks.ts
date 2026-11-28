/**
 * Characters a Markdown link target cannot hold as they are, or would read as an entity, math or the end
 * of a code span opened earlier in the paragraph; others, such as `é`, stay.
 */
const CHARACTERS_TO_ENCODE = /[ ()<>#%&$`]/g;
const FILE_EXTENSION = /\.[^./\\]+$/;
const NAME_SEPARATORS = /[-_]+/g;
const ALT_TEXT_SPECIAL_CHARACTERS = /[\\[\]&$*_~^=<|:]/g;
const SPACES_AND_BACKTICKS = /[ `]+/g;
/** The sanitizer drops an attribute that could end a comment or CDATA section, or close a raw-text element. */
const COMMENT_AND_CDATA_ENDINGS = /(--!?|\])>/g;
const RAW_TEXT_CLOSING_TAGS = /<(\/(?:style|script|title|xmp|textarea|noscript|iframe|noembed|noframes))/gi;
const TWO_DIGITS = 2;
const HEXADECIMAL = 16;

/** A relative link target with forward slashes, encoded only where Markdown needs it. */
export function attachmentLinkTarget(relativePath: string): string {
  return relativePath
    .replaceAll('\\', '/')
    .replace(
      CHARACTERS_TO_ENCODE,
      (character) => `%${character.charCodeAt(0).toString(HEXADECIMAL).toUpperCase()}`,
    );
}

/** Alt text read from the file name: `team-photo_2.png` gives `team photo 2`. */
export function altTextOf(fileName: string): string {
  return fileName.replace(FILE_EXTENSION, '').replace(NAME_SEPARATORS, ' ').trim();
}

/**
 * Alt text that reads back as written: it cannot end the link early or start math, an entity,
 * emphasis, a mark, an autolink or a bare web address, or split a table cell. Backticks are dropped,
 * not escaped, because a backslash does not stop one closing a code span opened earlier in the paragraph.
 * A space breaks up text the sanitizer would refuse in an attribute, so the picture keeps its alt.
 */
export function escapeAltText(altText: string): string {
  return withoutBackticks(altText)
    .replace(COMMENT_AND_CDATA_ENDINGS, '$1 >')
    .replace(RAW_TEXT_CLOSING_TAGS, '< $1')
    .replace(ALT_TEXT_SPECIAL_CHARACTERS, String.raw`\$&`);
}

/** Alt text with its backticks left out, keeping one space where they stood between words. */
export function withoutBackticks(altText: string): string {
  return altText.replace(SPACES_AND_BACKTICKS, (run, offset: number) => {
    if (!run.includes('`')) return run;
    const isAtAnEnd = offset === 0 || offset + run.length === altText.length;
    return run.includes(' ') && !isAtAnEnd ? ' ' : '';
  });
}

export function imageMarkdown(relativePath: string): string {
  const fileName = relativePath.split('/').at(-1) ?? relativePath;
  return `![${escapeAltText(altTextOf(fileName))}](${attachmentLinkTarget(relativePath)})`;
}

/** A pasted picture has no name, so it is named after the document and the local time. */
export function pastedImageName(documentFileName: string, now: Date): string {
  const documentName = documentFileName.replace(FILE_EXTENSION, '');
  const date = [now.getFullYear(), now.getMonth() + 1, now.getDate()].map(twoDigits).join('-');
  const time = [now.getHours(), now.getMinutes(), now.getSeconds()].map(twoDigits).join('-');
  return `${documentName} ${date} ${time}.png`;
}

function twoDigits(value: number): string {
  return String(value).padStart(TWO_DIGITS, '0');
}
