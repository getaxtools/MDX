const PLAINLY_SHOWN_TEXT = /^[\p{L}\p{N}\p{M}\p{P}\p{S} ]*$/u;
const MISLEADING_CHARACTER =
  /[/\\?#%\u2044\u2215\u2571\u2800\u29F5\u29F8\uFE68\uFF0F\uFF3C\p{Default_Ignorable_Code_Point}]/u;
const FIRST_OVERLAY_MARK = 0x334;
const LAST_OVERLAY_MARK = 0x338;
const FIRST_SYMBOL_OVERLAY_MARK = 0x20d0;
const LAST_SYMBOL_OVERLAY_MARK = 0x20ff;

/** Overlay marks strike through the character before them, so they can draw a slash over plain text. */
function hasOverlayMark(text: string): boolean {
  for (let index = 0; index < text.length; index++) {
    const codeUnit = text.charCodeAt(index);
    if (codeUnit >= FIRST_OVERLAY_MARK && codeUnit <= LAST_OVERLAY_MARK) return true;
    if (codeUnit >= FIRST_SYMBOL_OVERLAY_MARK && codeUnit <= LAST_SYMBOL_OVERLAY_MARK) return true;
  }
  return false;
}

/**
 * Decodes one path part for display. It stays encoded unless every decoded character shows plainly and
 * cannot pass for a path separator, a query, a fragment or another escape.
 */
export function readableAddressPart(part: string): string {
  let decoded: string;
  try {
    decoded = decodeURIComponent(part);
  } catch {
    return part;
  }
  const isPlainlyShown =
    PLAINLY_SHOWN_TEXT.test(decoded) && !MISLEADING_CHARACTER.test(decoded) && !hasOverlayMark(decoded);
  return isPlainlyShown ? decoded : part;
}

export interface WebAddressParts {
  readonly host: string;
  readonly pathSegments: readonly string[];
}

export function webAddressParts(address: string): WebAddressParts | undefined {
  if (!URL.canParse(address)) return undefined;
  const url = new URL(address);
  return {
    host: url.host,
    pathSegments: url.pathname
      .split('/')
      .filter((segment) => segment !== '')
      .map(readableAddressPart),
  };
}

/** The address with its path decoded for reading; the query and fragment stay as the address gives them. */
export function readableWebAddress(address: string): string | undefined {
  if (!URL.canParse(address)) return undefined;
  const url = new URL(address);
  const path = url.pathname.split('/').map(readableAddressPart).join('/');
  return `${url.protocol}//${url.host}${path}${url.search}${url.hash}`;
}
