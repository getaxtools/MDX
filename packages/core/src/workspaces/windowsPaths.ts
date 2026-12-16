import type { DocumentLocation } from '@mdx/platform';

const DRIVE_ROOT = /^[a-z]:$/i;
const UNC_PREFIX = '\\\\';
const DEVICE_PREFIX = /^\\\\[?.](\\|$)/;
// The long form the desktop app itself reports for a network share or a very long path.
const LONG_FORM_PREFIX = /^\\\\\?\\([A-Za-z]:\\|UNC\\[^\\]+\\[^\\]+(\\|$))/;
const LONG_SHARE_PREFIX = '\\\\?\\UNC\\';

interface SplitPath {
  /** `C:` or `\\server\share`, compared without regard to case. */
  readonly root: string;
  readonly segments: readonly string[];
}

/** Splits an absolute Windows path into its drive or share and its folders; undefined when it is relative. */
function splitAbsolutePath(path: string): SplitPath | undefined {
  const normalized = path.replaceAll('/', '\\');
  if (normalized.startsWith(LONG_SHARE_PREFIX)) return splitShare(LONG_SHARE_PREFIX, normalized);
  if (normalized.startsWith(UNC_PREFIX)) return splitShare(UNC_PREFIX, normalized);
  const [drive, ...segments] = normalized.split('\\');
  if (drive === undefined || !DRIVE_ROOT.test(drive)) return undefined;
  return { root: drive.toUpperCase(), segments: segments.filter(Boolean) };
}

function splitShare(prefix: string, path: string): SplitPath | undefined {
  const [server, share, ...segments] = path.slice(prefix.length).split('\\');
  if (!server || !share) return undefined;
  return { root: `${prefix}${server}\\${share}`, segments: segments.filter(Boolean) };
}

export function isAbsoluteWindowsPath(path: string): boolean {
  return splitAbsolutePath(path) !== undefined;
}

/**
 * The path as seen from a folder, with forward slashes, when both are on the same drive or share; undefined
 * when they are not, since a relative path cannot cross drives.
 */
export function relativePathFrom(folder: string, path: string): string | undefined {
  const from = splitAbsolutePath(folder);
  const to = splitAbsolutePath(path);
  if (!from || to?.root.toLowerCase() !== from.root.toLowerCase()) return undefined;
  let common = 0;
  while (
    common < from.segments.length &&
    common < to.segments.length &&
    from.segments[common]?.toLowerCase() === to.segments[common]?.toLowerCase()
  ) {
    common += 1;
  }
  const upward = from.segments.slice(common).map(() => '..');
  const relative = [...upward, ...to.segments.slice(common)].join('/');
  return relative === '' ? '.' : relative;
}

/**
 * Resolves a path written in a workspace file against the file's folder, with backslashes and with `.` and
 * `..` worked out. Undefined for forms the app never writes and Windows would read differently: rooted
 * without a drive, drive-relative, device paths and stream names, even in a segment that `..` removes.
 * The desktop side applies the same rules.
 */
export function resolvePathFrom(folder: string, written: string): string | undefined {
  const normalized = written.replaceAll('/', '\\');
  const start = startingPoint(folder, normalized);
  if (!start || start.rest.some((segment) => segment.includes(':'))) return undefined;
  const segments = [...start.segments];
  for (const segment of start.rest) {
    if (segment === '' || segment === '.') continue;
    if (segment === '..') segments.pop();
    else segments.push(segment);
  }
  return joinPath(start.root, segments);
}

function startingPoint(
  folder: string,
  written: string,
): (SplitPath & { rest: readonly string[] }) | undefined {
  const isDevice = DEVICE_PREFIX.test(written) && !LONG_FORM_PREFIX.test(written);
  if (isDevice || DRIVE_ROOT.test(written)) return undefined;
  const absolute = splitAbsolutePath(written);
  if (absolute) return { root: absolute.root, segments: [], rest: absolute.segments };
  const base = written.startsWith('\\') ? undefined : splitAbsolutePath(folder);
  return base && { ...base, rest: written.split('\\') };
}

function joinPath(root: string, segments: readonly string[]): string {
  return segments.length === 0 ? `${root}\\` : `${root}\\${segments.join('\\')}`;
}

/** A location for a path that was not opened yet, keyed as the desktop app keys Windows paths. */
export function locationOfPath(path: string): DocumentLocation {
  const fileName = path.split('\\').filter(Boolean).at(-1) ?? path;
  return { canonicalKey: path.toLowerCase(), displayPath: path, fileName };
}
