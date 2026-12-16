import { createTranslator } from '@mdx/i18n';
import { InMemoryDocumentFiles } from '@mdx/platform';
import { describe, expect, it } from 'vitest';
import { commandForRecentFileMenuItem, recentFileContextMenuItems } from './recentFileContextMenu';

const translator = createTranslator();
const recentFile = { location: InMemoryDocumentFiles.locationOf('a.md'), isPinned: false, lastOpenedAtMs: 1 };

describe('recent file context menu', () => {
  it('offers Locate only for a file that is missing or out of reach', () => {
    const availableIds = recentFileContextMenuItems(recentFile, translator).map((item) => item.id);
    const missingIds = recentFileContextMenuItems(recentFile, translator, { isAvailable: false }).map(
      (item) => item.id,
    );

    expect(availableIds).not.toContain('locate');
    expect(missingIds).toEqual([
      'open',
      'locate',
      'copyPath',
      'revealInFileManager',
      'pin',
      'remove',
      'clearUnpinned',
    ]);
  });

  it('offers no Locate, Copy Path or Reveal for a web entry', () => {
    const webEntry = {
      location: {
        canonicalKey: 'https://docs.example.org/guide.md',
        displayPath: 'https://docs.example.org/guide.md',
        fileName: 'guide.md',
      },
      isPinned: false,
      lastOpenedAtMs: 1,
    };

    const ids = recentFileContextMenuItems(webEntry, translator, { isAvailable: false }).map(
      (item) => item.id,
    );

    expect(ids).toEqual(['open', 'pin', 'remove', 'clearUnpinned']);
  });

  it('turns Locate into a command for that file', () => {
    expect(commandForRecentFileMenuItem('locate', recentFile)).toEqual({
      kind: 'locateRecentFile',
      canonicalKey: recentFile.location.canonicalKey,
    });
    expect(commandForRecentFileMenuItem('copyPath', recentFile)).toEqual({
      kind: 'copyPath',
      path: recentFile.location.displayPath,
    });
  });
});
