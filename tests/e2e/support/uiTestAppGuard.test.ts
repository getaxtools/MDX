import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { refusalToLaunch, uiTestAppPath, uiTestBuildFrom } from './uiTestAppGuard';

const UI_TEST_APP = join(tmpdir(), 'build', 'mdx-ui-test.exe');

describe('refusalToLaunch', () => {
  let root: string;
  let realFolder: string;
  let profile: string;
  let documents: string;

  beforeEach(() => {
    root = realpathSync.native(mkdtempSync(join(tmpdir(), 'mdx-guard-test-')));
    realFolder = join(root, 'real-roaming', 'getaxtools', 'MDX');
    profile = join(root, 'profile');
    documents = join(root, 'documents');
    for (const folder of [realFolder, profile, documents, join(profile, 'nested')]) {
      mkdirSync(folder, { recursive: true });
    }
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  function refusal(
    overrides: {
      appPath?: string;
      dataFolder?: string | undefined;
      documentsFolder?: string | undefined;
      pickedFolders?: string[];
      inheritedPickVariables?: string[];
    } = {},
  ): string | undefined {
    return refusalToLaunch({
      appPath: UI_TEST_APP,
      dataFolder: profile,
      documentsFolder: documents,
      pickedFolders: [],
      inheritedPickVariables: [],
      realFolders: [realFolder],
      ...overrides,
    });
  }

  it('lets the UI test app start on isolated folders', () => {
    expect(refusal()).toBeUndefined();
    expect(refusal({ pickedFolders: [join(profile, 'made-later')] })).toBeUndefined();
  });

  it('refuses an app that is not the UI test app', () => {
    expect(refusal({ appPath: join(tmpdir(), 'build', 'mdx.exe') })).toMatch(/UI test app/);
  });

  it('refuses a launch without a data folder override', () => {
    expect(refusal({ dataFolder: undefined })).toMatch(/data folder/);
    expect(refusal({ dataFolder: '' })).toMatch(/data folder/);
  });

  it('refuses a launch without a documents folder override', () => {
    expect(refusal({ documentsFolder: undefined })).toMatch(/documents folder/);
  });

  it('refuses a relative data folder', () => {
    expect(refusal({ dataFolder: 'profile' })).toMatch(/absolute/);
  });

  it('refuses a data folder that does not exist', () => {
    expect(refusal({ dataFolder: join(root, 'missing') })).toMatch(/exist/);
  });

  it('refuses a data folder that is, holds or lies inside a real app folder', () => {
    mkdirSync(join(realFolder, 'notes-index'));
    for (const dataFolder of [
      realFolder,
      join(realFolder, 'notes-index'),
      dirname(realFolder),
      realFolder.toUpperCase(),
    ]) {
      expect(refusal({ dataFolder }), dataFolder).toMatch(/real/);
    }
  });

  it('refuses a data folder that leads to a real app folder through a junction', () => {
    const junction = join(profile, 'junction');
    symlinkSync(realFolder, junction, 'junction');
    mkdirSync(join(realFolder, 'deeper'));

    for (const dataFolder of [junction, join(junction, 'deeper')]) {
      expect(refusal({ dataFolder }), dataFolder).toMatch(/real/);
    }
  });

  it('refuses the other spellings of a real app folder', () => {
    if (process.platform !== 'win32') return;
    const drive = realFolder.slice(0, 1);
    const verbatim = '\\\\?\\';
    const localhostShare = `\\\\localhost\\${drive}$\\`;
    for (const dataFolder of [
      verbatim + realFolder,
      localhostShare + realFolder.slice(3),
      `${realFolder}. `,
      `${realFolder}\\.`,
      `${realFolder}::$INDEX_ALLOCATION`,
    ]) {
      expect(refusal({ dataFolder }), dataFolder).toBeDefined();
    }
  });

  it('refuses a data folder outside the temporary folder', () => {
    expect(refusal({ dataFolder: process.cwd() })).toMatch(/temporary/);
  });

  it('refuses a picked folder outside the temporary folder or in a real app folder', () => {
    expect(refusal({ pickedFolders: [process.cwd()] })).toMatch(/temporary/);
    expect(refusal({ pickedFolders: [join(realFolder, 'picked')] })).toMatch(/real/);
    expect(refusal({ pickedFolders: ['relative'] })).toMatch(/absolute/);
  });

  it('refuses the temporary folder itself, though a folder inside it is fine', () => {
    expect(refusal({ pickedFolders: [tmpdir()] })).toMatch(/temporary/);
    expect(refusal({ dataFolder: tmpdir() })).toMatch(/temporary/);
    expect(refusal({ pickedFolders: [join(root, 'picked-later')] })).toBeUndefined();
  });

  it('refuses a junction inside the data or documents folder, which could lead out of it', () => {
    symlinkSync(realFolder, join(profile, 'nested', 'junction'), 'junction');
    expect(refusal()).toMatch(/link/);
    rmSync(join(profile, 'nested'), { recursive: true });
    symlinkSync(realFolder, join(documents, 'junction'), 'junction');
    expect(refusal()).toMatch(/link/);
  });

  it('refuses answers to the folder picker that the environment left behind', () => {
    expect(refusal({ inheritedPickVariables: ['MDX_PICKED_FOLDER'] })).toMatch(/MDX_PICKED_FOLDER/);
  });
});

describe('uiTestAppPath', () => {
  it('names the debug and the release-like build apart', () => {
    expect(basename(dirname(uiTestAppPath('debug')))).toBe('debug');
    expect(basename(dirname(uiTestAppPath('release')))).toBe('release');
  });
});

describe('uiTestBuildFrom', () => {
  it('picks the release-like build only when asked for it', () => {
    expect(uiTestBuildFrom({ MDX_UI_TEST_BUILD: 'release' })).toBe('release');
    expect(uiTestBuildFrom({ MDX_UI_TEST_BUILD: 'other' })).toBe('debug');
    expect(uiTestBuildFrom({})).toBe('debug');
  });
});
