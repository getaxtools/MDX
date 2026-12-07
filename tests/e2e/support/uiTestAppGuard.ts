import { readdirSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, isAbsolute, join, sep } from 'node:path';

export type UiTestBuild = 'debug' | 'release';

const UI_TEST_APP_NAME = process.platform === 'win32' ? 'mdx-ui-test.exe' : 'mdx-ui-test';
const APP_FOLDERS = ['getaxtools', 'MDX'];

/** The release-like app when `MDX_UI_TEST_BUILD=release`, otherwise the debug one. */
export function uiTestBuildFrom(environment: NodeJS.ProcessEnv): UiTestBuild {
  return environment.MDX_UI_TEST_BUILD === 'release' ? 'release' : 'debug';
}

export function uiTestAppPath(build: UiTestBuild): string {
  return join(
    import.meta.dirname,
    ...['..', '..', '..', 'apps', 'desktop', 'src-tauri', 'target', build, UI_TEST_APP_NAME],
  );
}

/** The folders the shipped app uses for the user's data, which no test may start the app on. */
export function realAppFolders(): string[] {
  return [process.env.APPDATA, process.env.LOCALAPPDATA, process.env.XDG_DATA_HOME]
    .filter((folder): folder is string => folder !== undefined && folder !== '')
    .map((folder) => join(folder, ...APP_FOLDERS));
}

/** The variables that answer the folder picker and the save dialog; a test names them itself, and none is inherited. */
export const PICKED_FOLDER_VARIABLES = [
  'MDX_PICKED_FOLDER',
  'MDX_UI_TEST_PICKED_FOLDERS',
  'MDX_UI_TEST_SAVED_FILE',
] as const;

export interface LaunchSettings {
  readonly appPath: string;
  readonly dataFolder: string | undefined;
  readonly documentsFolder: string | undefined;
  readonly pickedFolders: readonly string[];
  /** The picker variables the test did not name itself but the environment carries. */
  readonly inheritedPickVariables: readonly string[];
  readonly realFolders: readonly string[];
}

/**
 * Why a launch would not keep to an isolated profile, or undefined when it would. The app checks the
 * same again itself; this stops the test before any process starts.
 */
export function refusalToLaunch(settings: LaunchSettings): string | undefined {
  if (basename(settings.appPath).toLowerCase() !== UI_TEST_APP_NAME) {
    return `Only the UI test app may run in tests, not ${basename(settings.appPath)}`;
  }
  const inherited = settings.inheritedPickVariables[0];
  if (inherited !== undefined) {
    return `${inherited} was inherited from the environment, not named by the test`;
  }
  const linkRefusal =
    refusalOfLinkInside(settings.dataFolder) ?? refusalOfLinkInside(settings.documentsFolder);
  const folderRefusal =
    refusalOfFolder(
      { name: 'data folder', folder: settings.dataFolder, mustExist: true },
      settings.realFolders,
    ) ??
    refusalOfFolder(
      { name: 'documents folder', folder: settings.documentsFolder, mustExist: true },
      settings.realFolders,
    );
  if (folderRefusal !== undefined) return folderRefusal;
  if (linkRefusal !== undefined) return linkRefusal;
  for (const picked of settings.pickedFolders) {
    const pickedRefusal = refusalOfFolder(
      { name: 'picked folder', folder: picked, mustExist: false },
      settings.realFolders,
    );
    if (pickedRefusal !== undefined) return pickedRefusal;
  }
  return undefined;
}

interface FolderToCheck {
  readonly name: string;
  readonly folder: string | undefined;
  readonly mustExist: boolean;
}

function refusalOfFolder(
  { name, folder, mustExist }: FolderToCheck,
  realFolders: readonly string[],
): string | undefined {
  if (folder === undefined || folder === '') return `The ${name} override is not set`;
  if (!isAbsolute(folder) || folder.split(/[\\/]/).includes('..')) {
    return `The ${name} is not an absolute folder: ${folder}`;
  }
  const resolved = resolveAsFarAsPossible(folder);
  if (mustExist && !exists(resolved)) return `The ${name} does not exist: ${folder}`;
  const temporaryKey = comparable(resolveAsFarAsPossible(tmpdir()));
  if (comparable(resolved) === temporaryKey || !isInside(comparable(resolved), temporaryKey)) {
    return `The ${name} is not inside the temporary folder: ${folder}`;
  }
  const resolvedKey = comparable(resolved);
  const isRealFolder = realFolders.some((real) => {
    const realKey = comparable(resolveAsFarAsPossible(real));
    return isInside(resolvedKey, realKey) || isInside(realKey, resolvedKey);
  });
  return isRealFolder ? `The ${name} is, holds or leads to a real app folder: ${folder}` : undefined;
}

/** A symbolic link or junction inside a folder could lead the app out of it, so none may be there. */
function refusalOfLinkInside(folder: string | undefined): string | undefined {
  const link = folder === undefined ? undefined : findLinkInside(folder);
  return link === undefined ? undefined : `A link lies inside a folder the app will use: ${link}`;
}

function findLinkInside(folder: string): string | undefined {
  let entries;
  try {
    entries = readdirSync(folder, { withFileTypes: true });
  } catch {
    return undefined;
  }
  for (const entry of entries) {
    const path = join(folder, entry.name);
    if (entry.isSymbolicLink()) return path;
    const nestedLink = entry.isDirectory() ? findLinkInside(path) : undefined;
    if (nestedLink !== undefined) return nestedLink;
  }
  return undefined;
}

/** Resolves links, short names and aliases of the part that exists and keeps the rest as written. */
function resolveAsFarAsPossible(path: string): string {
  const missingTail: string[] = [];
  let existing = path;
  for (;;) {
    try {
      return join(withoutVerbatimPrefix(realpathSync.native(existing)), ...missingTail.reverse());
    } catch {
      const parent = dirname(existing);
      if (parent === existing) return path;
      missingTail.push(basename(existing));
      existing = parent;
    }
  }
}

function exists(path: string): boolean {
  try {
    realpathSync.native(path);
    return true;
  } catch {
    return false;
  }
}

function withoutVerbatimPrefix(path: string): string {
  const verbatim = '\\\\?\\';
  if (path.startsWith(`${verbatim}UNC${sep}`)) return `${sep}${sep}${path.slice(verbatim.length + 4)}`;
  return path.startsWith(verbatim) ? path.slice(verbatim.length) : path;
}

function comparable(folder: string): string {
  return join(folder).toLowerCase();
}

function isInside(folder: string, parent: string): boolean {
  return folder === parent || folder.startsWith(parent.endsWith(sep) ? parent : parent + sep);
}
