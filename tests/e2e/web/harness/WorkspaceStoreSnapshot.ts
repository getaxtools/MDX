import { InMemoryWorkspaceStore, type WorkspaceListName } from '@mdx/platform';
import type { WorkspaceStoreSnapshot } from './HarnessSeed';

const WINDOW_ID = 'main';

export async function snapshotOfWorkspaceStore(
  store: InMemoryWorkspaceStore,
): Promise<WorkspaceStoreSnapshot> {
  const workspaces = await Promise.all(
    (await store.loadRegistry()).map(async (workspace) => {
      const contents = await store.loadWorkspace(workspace.id, WINDOW_ID);
      return { workspace, lists: contents?.lists ?? {}, windowSession: contents?.windowSession ?? null };
    }),
  );
  return { workspaces, appValues: await store.loadAppValues() };
}

export async function fillWorkspaceStore(
  store: InMemoryWorkspaceStore,
  snapshot: WorkspaceStoreSnapshot,
): Promise<void> {
  for (const { workspace, lists, windowSession } of snapshot.workspaces) {
    await store.saveWorkspace(workspace);
    for (const [listName, value] of Object.entries(lists))
      await store.saveList(workspace.id, listName as WorkspaceListName, value);
    if (windowSession !== null) await store.saveWindowSession(WINDOW_ID, workspace.id, windowSession);
  }
  for (const [key, value] of Object.entries(snapshot.appValues)) await store.saveAppValue(key, value);
}
