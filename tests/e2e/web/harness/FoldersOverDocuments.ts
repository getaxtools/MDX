import {
  InMemoryFolders,
  type FolderSearchResults,
  type InMemoryDocumentFiles,
  type InMemoryFolderContents,
} from '@mdx/platform';

/** Folders whose search reads the text the documents hold now, as the real search reads the disk. */
export class FoldersOverDocuments extends InMemoryFolders {
  constructor(
    contentsByFolder: Readonly<Record<string, InMemoryFolderContents>>,
    private readonly documentFiles: InMemoryDocumentFiles,
  ) {
    super(contentsByFolder);
  }

  override searchDocuments(folderPaths: readonly string[], query: string): Promise<FolderSearchResults> {
    Object.assign(this.documentTexts, this.documentFiles.textsByPath());
    return super.searchDocuments(folderPaths, query);
  }
}
