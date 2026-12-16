import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { describe, expect, it } from 'vitest';

const REPOSITORY = resolve(import.meta.dirname, '..', '..', '..');
/** What the window loads before the first document shows: the entry and the viewer it starts. */
const START_MODULES = ['apps/desktop/src/main.ts', 'apps/desktop/src/startViewerApp.ts'];
/** Code that loads on first use only, in chunks of its own. */
const LAZY_CODE = [
  /^packages\/editor\/src\/rich-text\//,
  /^packages\/editor\/src\/formulas\//,
  /^packages\/editor\/src\/formula-paste\//,
  /^packages\/editor\/src\/createSourceEditor\.ts$/,
  /^packages\/ui\/src\/features\/equation\/(EquationDialog|TemplateGallery|equationTemplates|supportedTexCommands|texCommands|visual\/)/,
  /^@codemirror\//,
  /^@lezer\//,
  /^mathlive$/,
  /^mathml-to-latex$/,
  /^packages\/ui\/src\/features\/samples\/.*\.md\?raw$/,
];
/** Panels and dialogs the start page does not show, loaded when first opened. */
const PANELS_OFF_THE_START_PAGE = [
  'packages/ui/src/features/about/AboutDialog.svelte',
  'packages/ui/src/features/command-palette/CommandPalette.svelte',
  'packages/ui/src/features/control-wheel/KindSettingsPopup.svelte',
  'packages/ui/src/features/folder-search/FolderSearchPanel.svelte',
  'packages/ui/src/features/help/KeyboardShortcutsDialog.svelte',
  'packages/ui/src/features/notes/NoteExportDialog.svelte',
  'packages/ui/src/features/notes/NoteFromTemplateDialog.svelte',
  'packages/ui/src/features/notes/NoteImportDialog.svelte',
  'packages/ui/src/features/notes/NoteLinkUpdatesDialog.svelte',
  'packages/ui/src/features/notes/NoteTrashDialog.svelte',
  'packages/ui/src/features/remote-documents/OpenWebAddressDialog.svelte',
  'packages/ui/src/features/outline/OutlinePanel.svelte',
  'packages/ui/src/features/table-paste/PasteTableDialog.svelte',
  'packages/ui/src/features/prompt-injection/PromptInjectionPanel.svelte',
  'packages/ui/src/features/settings/SettingsDialog.svelte',
  'packages/ui/src/features/word-goals/WordGoalDialog.svelte',
  'packages/ui/src/features/workspaces/NewWorkspacePreview.svelte',
  'packages/ui/src/features/workspaces/NotesLocationStep.svelte',
  'packages/ui/src/features/workspaces/WorkspaceDialogs.svelte',
  'packages/ui/src/features/workspaces/WorkspaceFileConfirmation.svelte',
  'packages/ui/src/features/workspaces/WorkspaceNameDialog.svelte',
  'packages/ui/src/features/workspaces/WorkspaceSwitcher.svelte',
];
/** The code of each workspace kind or feature, loaded when it starts or first shows. */
const CODE_OF_KINDS_AND_FEATURES: Readonly<Record<string, readonly string[]>> = {
  specViewer: [
    'packages/ui/src/features/spec-viewer/specViewerCode.ts',
    'packages/ui/src/features/spec-viewer/SpecViewerActions.ts',
    'packages/ui/src/features/spec-viewer/SpecDocumentRenderings.ts',
    'packages/ui/src/features/spec-viewer/SpecProjectChecks.ts',
    'packages/ui/src/features/spec-viewer/ProjectTextCache.ts',
    'packages/ui/src/features/spec-viewer/activeChangeFindings.ts',
    'packages/ui/src/features/spec-viewer/specCrossLinkTargets.ts',
    'packages/ui/src/features/spec-viewer/SpecChangePage.svelte',
    'packages/ui/src/features/spec-viewer/SpecDashboard.svelte',
    'packages/ui/src/features/spec-viewer/SpecFeaturePage.svelte',
    'packages/ui/src/features/spec-viewer/SpecPreviewPage.svelte',
    'packages/ui/src/features/spec-viewer/SpecProblemsList.svelte',
    'packages/ui/src/features/spec-viewer/SpecProjectsSection.svelte',
  ],
  promptInjectionCheck: ['packages/ui/src/features/prompt-injection/checkInjectionText.ts'],
  notes: [
    'packages/ui/src/features/notes/notesCode.ts',
    'packages/ui/src/features/notes/NotesActions.ts',
    'packages/ui/src/features/notes/NotesIndexActions.ts',
    'packages/ui/src/features/notes/NoteTemplateActions.ts',
    'packages/ui/src/features/notes/NoteTransferActions.ts',
    'packages/ui/src/features/notes/NoteTrashActions.ts',
    'packages/ui/src/features/notes-location/NotesLocationActions.ts',
    'packages/ui/src/features/notes-location/NotesMoveActions.ts',
    'packages/ui/src/features/protected-notes/ProtectedNotesActions.ts',
    'packages/ui/src/features/protected-notes/ProtectedCopy.ts',
    'packages/ui/src/features/protected-notes/ProtectedNoteSearch.ts',
    'packages/ui/src/features/notes-location/notesMoveText.ts',
    'packages/ui/src/features/notes/NoteBacklinks.svelte',
    'packages/ui/src/features/notes/NotesSection.svelte',
    'packages/ui/src/features/notes/NoteTagsSection.svelte',
    'packages/ui/src/features/notes/NoteTreeLevel.svelte',
    'packages/ui/src/features/notes-location/NotesLocationMissing.svelte',
    'packages/ui/src/features/notes-location/NotesMoveDialog.svelte',
    'packages/ui/src/features/protected-notes/ProtectedNotesSection.svelte',
  ],
};
const MODULE_EXTENSIONS = ['', '.ts', '.svelte', '.js', '/index.ts'];
/** `import x from 'y'`, `export { x } from 'y'` and `import 'y'`, leaving out type-only imports. */
const STATIC_IMPORT = /^\s*(?:import|export)\s+(?!type\s)(?:[^'";]*?\sfrom\s+)?['"]([^'"]+)['"]/gm;

function packageEntries(packageName: string): Readonly<Record<string, string>> {
  const manifest = JSON.parse(
    readFileSync(join(REPOSITORY, 'packages', packageName, 'package.json'), 'utf8'),
  ) as { exports: Record<string, string | { default: string }> };
  return Object.fromEntries(
    Object.entries(manifest.exports).map(([subpath, target]) => [
      subpath,
      join('packages', packageName, typeof target === 'string' ? target : target.default),
    ]),
  );
}

function repositoryPath(absolute: string): string {
  return relative(REPOSITORY, absolute).split(sep).join('/');
}

/** A module's path in the repository, or the bare name of a dependency outside it. */
function resolved(specifier: string, importer: string): string {
  const workspacePackage = /^@mdx\/([^/]+)(\/.*)?$/.exec(specifier);
  if (workspacePackage) {
    const entry = packageEntries(workspacePackage[1] ?? '')[`.${workspacePackage[2] ?? ''}`];
    if (!entry) throw new Error(`${specifier} is not exported`);
    return repositoryPath(join(REPOSITORY, entry));
  }
  if (!specifier.startsWith('.')) return specifier;
  // A query such as `?inline` or `?worker` brings in text or a separate file, not code to follow.
  const [path = '', query] = specifier.split('?');
  if (query !== undefined) return `${repositoryPath(join(REPOSITORY, dirname(importer), path))}?${query}`;
  const base = join(REPOSITORY, dirname(importer), specifier);
  const found = MODULE_EXTENSIONS.map((extension) => `${base}${extension}`).find(
    (candidate) => existsSync(candidate) && statSync(candidate).isFile(),
  );
  if (!found) throw new Error(`Cannot find ${specifier} from ${importer}`);
  return repositoryPath(found);
}

function staticImportsOf(path: string): string[] {
  const source = readFileSync(join(REPOSITORY, path), 'utf8');
  const code = path.endsWith('.svelte')
    ? [...source.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/g)].map((match) => match[1]).join('\n')
    : source;
  return [...code.matchAll(STATIC_IMPORT)].map((match) => resolved(match[1] ?? '', path));
}

/** Every module the start modules reach without a dynamic `import()`. */
function startGraph(): Set<string> {
  const reached = new Set<string>();
  const waiting = [...START_MODULES];
  for (let path = waiting.pop(); path !== undefined; path = waiting.pop()) {
    if (reached.has(path)) continue;
    reached.add(path);
    const isInRepository = path.includes('/') && existsSync(join(REPOSITORY, path));
    if (isInRepository && /\.(ts|svelte)$/.test(path)) waiting.push(...staticImportsOf(path));
  }
  return reached;
}

describe('the start chunk', () => {
  it('the start chunk contains no Rich text, equation or paste code', () => {
    const graph = startGraph();

    expect([...graph].filter((path) => LAZY_CODE.some((pattern) => pattern.test(path)))).toEqual([]);
    expect(graph.has('packages/ui/src/features/viewer/ViewerApp.svelte')).toBe(true);
  });

  it('the start chunk holds no panel the start page does not show', () => {
    const graph = startGraph();

    expect(PANELS_OFF_THE_START_PAGE.filter((path) => existsSync(join(REPOSITORY, path)))).toEqual(
      PANELS_OFF_THE_START_PAGE,
    );
    expect(PANELS_OFF_THE_START_PAGE.filter((path) => graph.has(path))).toEqual([]);
  });

  it('the start chunk holds no module of a kind or feature', () => {
    const graph = startGraph();
    const kindModules = Object.values(CODE_OF_KINDS_AND_FEATURES).flat();

    expect(kindModules.filter((path) => existsSync(join(REPOSITORY, path)))).toEqual(kindModules);
    expect(kindModules.filter((path) => graph.has(path))).toEqual([]);
    expect(graph.has('packages/ui/src/features/viewer/ViewerController.ts')).toBe(true);
  });

  it('the core and renderer packages are free of side effects, so lazy code they export can leave the start chunk', () => {
    const sideEffectsOf = (packageName: string): unknown =>
      (
        JSON.parse(readFileSync(join(REPOSITORY, 'packages', packageName, 'package.json'), 'utf8')) as {
          sideEffects?: unknown;
        }
      ).sideEffects;

    expect([sideEffectsOf('core'), sideEffectsOf('renderer')]).toEqual([false, false]);
  });
});
