/** The path of a spec project file among the documents, where the app opens it from. */
export function specProjectFilePath(root: string, relativePath: string): string {
  return `${root}\\${relativePath.replaceAll('/', '\\')}`;
}
