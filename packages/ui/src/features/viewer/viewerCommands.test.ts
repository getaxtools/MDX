import { describe, expect, it } from 'vitest';
import { commandForMenuItem } from './viewerCommands';

describe('commandForMenuItem', () => {
  it.each([
    ['openDocuments', { kind: 'openDocuments' }],
    ['saveDocument', { kind: 'saveDocument' }],
    ['saveDocumentAs', { kind: 'saveDocumentAs' }],
    ['saveAllDocuments', { kind: 'saveAllDocuments' }],
    ['reopenClosedTab', { kind: 'reopenClosedTab' }],
    ['clearUnpinnedRecentFiles', { kind: 'clearUnpinnedRecentFiles' }],
    ['closeActiveTab', { kind: 'closeActiveTab' }],
    ['showPasteTable', { kind: 'showPasteTable' }],
    ['copyAsHtml', { kind: 'copyAsHtml' }],
    ['exportAsHtml', { kind: 'exportDocument', format: 'html' }],
    ['exportAsPlainText', { kind: 'exportDocument', format: 'plainText' }],
    ['showFolderSearch', { kind: 'showFolderSearch' }],
    ['exportFavourites', { kind: 'exportFavourites' }],
    ['importFavourites', { kind: 'importFavourites' }],
    ['theme.dark', { kind: 'setTheme', theme: 'dark' }],
    ['readingWidth.narrow', { kind: 'setReadingWidth', readingWidth: 'narrow' }],
    ['typography.book', { kind: 'setTypography', typography: 'book' }],
    ['toggleSidebar', { kind: 'toggleSidebar' }],
    ['toggleStatusBar', { kind: 'toggleStatusBar' }],
    ['toggleToolbar', { kind: 'toggleToolbar' }],
    ['moveTabLeft', { kind: 'moveActiveTab', step: -1 }],
    ['togglePinActiveTab', { kind: 'togglePinActiveTab' }],
    ['closeInactiveTabs', { kind: 'closeInactiveTabs' }],
    ['showAbout', { kind: 'showAbout' }],
    ['openSample.markdownBasics', { kind: 'openSample', sample: 'markdownBasics' }],
    ['openSample.extendedSyntax', { kind: 'openSample', sample: 'extendedSyntax' }],
    ['openSample.math', { kind: 'openSample', sample: 'math' }],
    ['openStyleSample.github', { kind: 'openStyleSample', typography: 'github' }],
    ['openStyleSample.book', { kind: 'openStyleSample', typography: 'book' }],
    ['openStyleSample.academic', { kind: 'openStyleSample', typography: 'academic' }],
    ['showSettings', { kind: 'showSettings' }],
    ['toggleControlWheel', { kind: 'toggleControlWheel' }],
  ])('maps the %s menu item to %o', (menuItemId, command) => {
    expect(commandForMenuItem(menuItemId)).toEqual(command);
  });

  it('opens a recent file by its position in the Open Recent menu', () => {
    expect(commandForMenuItem('openRecent.0')).toEqual({ kind: 'openRecentFileAt', index: 0 });
    expect(commandForMenuItem('openRecent.9')).toEqual({ kind: 'openRecentFileAt', index: 9 });
  });

  it('reopens with an encoding chosen in the File menu, or detects it again', () => {
    expect(commandForMenuItem('reopenWithEncoding.shift_jis')).toEqual({
      kind: 'reopenWithEncoding',
      encoding: 'shift_jis',
    });
    expect(commandForMenuItem('reopenWithEncoding.detect')).toEqual({ kind: 'reopenWithEncoding' });
    expect(commandForMenuItem('reopenWithEncoding.klingon')).toBeUndefined();
  });

  it('ignores unknown menu items', () => {
    expect(commandForMenuItem('theme.neon')).toBeUndefined();
    expect(commandForMenuItem('typography.comic')).toBeUndefined();
    expect(commandForMenuItem('format-disk')).toBeUndefined();
    expect(commandForMenuItem('openRecent.x')).toBeUndefined();
    expect(commandForMenuItem('toString')).toBeUndefined();
  });
});
