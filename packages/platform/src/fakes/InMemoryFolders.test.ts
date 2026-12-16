import { describe, expect, it } from 'vitest';
import { InMemoryFolders } from './InMemoryFolders';

describe('InMemoryFolders', () => {
  it('lists what a folder holds after another program changed it', async () => {
    const folders = new InMemoryFolders({ 'C:/Docs': { documents: ['C:/Docs/a.md'] } });

    folders.setContents('C:/Docs', { documents: ['C:/Docs/a.md', 'C:/Docs/b.md'] });

    const listing = await folders.listFolderContents('C:/Docs');
    expect(listing.documents.map((document) => document.fileName)).toEqual(['a.md', 'b.md']);
  });

  it('reports what every folder lists now, apart from the contents it started with', () => {
    const started = { 'C:/Docs': { documents: ['C:/Docs/a.md'] } };
    const folders = new InMemoryFolders(started);

    folders.setContents('C:/More', { documents: [] });

    expect(Object.keys(folders.contentsOfFolders())).toEqual(['C:/Docs', 'C:/More']);
    expect(Object.keys(started)).toEqual(['C:/Docs']);
  });
});
