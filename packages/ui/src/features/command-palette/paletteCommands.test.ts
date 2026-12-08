import { WORKSPACE_KINDS, WorkspaceKindsState, type WorkspaceKind } from '@mdx/core';
import { createTranslator } from '@mdx/i18n';
import { describe, expect, it } from 'vitest';
import { COMMAND_SHORTCUTS } from '../shortcuts/commandShortcuts';
import { effectiveCommandShortcuts } from '../shortcuts/effectiveCommandShortcuts';
import { paletteCommands } from './paletteCommands';

const NOTES_BUILT_SPEC_VIEWER_PLANNED: readonly WorkspaceKind[] = [
  { id: 'markdownViewer', availability: 'built' },
  { id: 'notes', availability: 'built' },
  { id: 'specViewer', availability: 'planned' },
];

function kindSwitchesIn(enabledKindIds: string[], activeKindId: string): string[] {
  const workspaceKinds = WorkspaceKindsState.fromSaved(
    { enabledKindIds, activeKindId },
    NOTES_BUILT_SPEC_VIEWER_PLANNED,
  );
  return paletteCommands(createTranslator(), { shortcuts: effectiveCommandShortcuts({}), workspaceKinds })
    .filter(({ command }) => command.kind === 'switchWorkspaceKind')
    .map(({ label }) => label);
}

const commands = paletteCommands(createTranslator());
const labels = commands.map((command) => command.label);

describe('paletteCommands', () => {
  it('lists commands with their menu labels and shortcuts', () => {
    expect(commands).toContainEqual({
      command: { kind: 'openDocuments' },
      label: 'Open…',
      shortcut: 'Ctrl+O',
    });
  });

  it('leaves out the file arc keys, which need Ctrl held', () => {
    expect(labels).not.toContain('Move between files');
  });

  it('includes commands that have no shortcut', () => {
    expect(commands).toContainEqual({ command: { kind: 'openFolder' }, label: 'Open Folder…' });
    expect(commands).toContainEqual({ command: { kind: 'showOpenWebAddress' }, label: 'Open Web Address…' });
  });

  it('policy on: leaves out Open Web Address', () => {
    const turnedOff = paletteCommands(createTranslator(), {
      shortcuts: effectiveCommandShortcuts({}),
      workspaceKinds: WorkspaceKindsState.initial(WORKSPACE_KINDS),
      areWebDocumentsTurnedOff: true,
    });

    expect(turnedOff.map(({ command }) => command.kind)).not.toContain('showOpenWebAddress');
    expect(turnedOff.map(({ command }) => command.kind)).toContain('openFolder');
  });

  it('names theme, reading width and typography choices after their menu', () => {
    expect(labels).toContain('Theme: Dark');
    expect(labels).toContain('Reading Width: Full Width');
    expect(labels).toContain('Typography: Academic');
  });

  it('offers Settings, Copy as HTML and Clear All Data', () => {
    expect(labels).toEqual(expect.arrayContaining(['Settings…', 'Copy as HTML', 'Clear All Data…']));
  });

  it('offers Open Link only with the caret in a link', () => {
    const shortcuts = effectiveCommandShortcuts({});
    const workspaceKinds = WorkspaceKindsState.initial(WORKSPACE_KINDS);
    const openLink = { command: { kind: 'runEditorCommand', command: 'openLink' }, label: 'Open Link' };

    expect(paletteCommands(createTranslator(), { shortcuts, workspaceKinds })).not.toContainEqual(openLink);
    expect(
      paletteCommands(createTranslator(), { shortcuts, workspaceKinds, isCaretInLink: true }),
    ).toContainEqual(openLink);
  });

  it('leaves out the command palette itself', () => {
    expect(commands.some(({ command }) => command.kind === 'showCommandPalette')).toBe(false);
  });

  it('lists each command once', () => {
    const commandKeys = commands.map(({ command }) => JSON.stringify(command));

    expect(new Set(commandKeys).size).toBe(commandKeys.length);
  });

  it('offers Show Control Wheel with the effective shortcut', () => {
    const changed = paletteCommands(createTranslator(), {
      shortcuts: effectiveCommandShortcuts({ toggleControlWheel: ['ctrl', 'shift', 'J'] }),
      workspaceKinds: WorkspaceKindsState.initial(NOTES_BUILT_SPEC_VIEWER_PLANNED),
    });

    expect(commands).toContainEqual({
      command: { kind: 'toggleControlWheel' },
      label: 'Show Control Wheel',
      shortcut: 'Ctrl+Shift+Space',
    });
    expect(changed).toContainEqual({
      command: { kind: 'toggleControlWheel' },
      label: 'Show Control Wheel',
      shortcut: 'Ctrl+Shift+J',
    });
  });

  it('choose workspace kinds opens the workspace kinds page', () => {
    expect(commands).toContainEqual({
      command: { kind: 'showWorkspaceKindsPage' },
      label: 'Choose Workspace Kinds…',
    });
  });

  it('offers a switch for each enabled kind except the active one', () => {
    expect(kindSwitchesIn(['markdownViewer', 'notes'], 'markdownViewer')).toEqual(['Workspace Kind: Notes']);
    expect(kindSwitchesIn(['markdownViewer', 'notes'], 'notes')).toEqual(['Workspace Kind: Markdown viewer']);
  });

  it('offers every enabled kind of this version, Spec viewer included, in the fixed order', () => {
    const workspaceKinds = WorkspaceKindsState.fromSaved(
      { enabledKindIds: ['specViewer', 'notes', 'markdownViewer'], activeKindId: 'markdownViewer' },
      WORKSPACE_KINDS,
    );

    const offered = paletteCommands(createTranslator(), {
      shortcuts: effectiveCommandShortcuts({}),
      workspaceKinds,
    })
      .filter(({ command }) => command.kind === 'switchWorkspaceKind')
      .map(({ label }) => label);

    expect(offered).toEqual(['Workspace Kind: Notes', 'Workspace Kind: Spec viewer']);
  });

  it('never offers a planned or disabled kind', () => {
    expect(kindSwitchesIn(['markdownViewer', 'specViewer'], 'markdownViewer')).toEqual([]);
    expect(kindSwitchesIn(['markdownViewer'], 'markdownViewer')).toEqual([]);
  });

  it('offers each snippet, built-ins named in the display language', () => {
    const withSnippets = paletteCommands(createTranslator(), {
      shortcuts: effectiveCommandShortcuts({}),
      workspaceKinds: WorkspaceKindsState.initial(NOTES_BUILT_SPEC_VIEWER_PLANNED),
      snippets: [
        { id: 'builtIn.date', name: 'Date', trigger: 'date', body: '{{date}}' },
        { id: 'user.1', name: 'Sign-off', trigger: 'sig', body: 'Best' },
      ],
    });

    expect(withSnippets).toContainEqual({
      command: { kind: 'insertSnippet', snippetId: 'user.1' },
      label: 'Insert Snippet: Sign-off',
    });
    expect(withSnippets.map(({ label }) => label)).toContain('Insert Snippet: Date');
  });

  it('offers today’s note, templates and the trash only in a Notes workspace', () => {
    const translator = createTranslator();
    const kinds = paletteCommands(translator).map((entry) => entry.command.kind);
    const inNotes = paletteCommands(translator, {
      shortcuts: COMMAND_SHORTCUTS,
      workspaceKinds: WorkspaceKindsState.initial(WORKSPACE_KINDS),
      isNotesWorkspace: true,
    });

    expect(kinds).not.toContain('openTodaysNote');
    expect(inNotes.map((entry) => entry.label)).toEqual(
      expect.arrayContaining([
        "Open Today's Note",
        'New Note from Template…',
        'Show Trash',
        'Import Notes from a Folder…',
        'Export All Notes…',
      ]),
    );
  });

  it('offers Lock Protected Notes, with its shortcut, only in a Notes workspace', () => {
    const translator = createTranslator();
    const outside = paletteCommands(translator).map((entry) => entry.command.kind);
    const inNotes = paletteCommands(translator, {
      shortcuts: COMMAND_SHORTCUTS,
      workspaceKinds: WorkspaceKindsState.initial(WORKSPACE_KINDS),
      isNotesWorkspace: true,
    });

    expect(outside).not.toContain('lockProtectedNotes');
    expect(inNotes).toContainEqual({
      command: { kind: 'lockProtectedNotes' },
      label: 'Lock Protected Notes',
      shortcut: 'Ctrl+Alt+L',
    });
  });

  it('offers Check for Prompt Injection only while a document is shown', () => {
    const translator = createTranslator();
    const context = {
      shortcuts: COMMAND_SHORTCUTS,
      workspaceKinds: WorkspaceKindsState.initial(WORKSPACE_KINDS),
    };

    const withoutDocument = paletteCommands(translator, context).map((entry) => entry.command.kind);
    const withDocument = paletteCommands(translator, { ...context, hasDocument: true });

    expect(withoutDocument).not.toContain('checkForPromptInjection');
    expect(withDocument).toContainEqual({
      command: { kind: 'checkForPromptInjection' },
      label: 'Check for Prompt Injection',
    });
  });
});
