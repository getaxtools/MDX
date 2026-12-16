import type { Locator } from 'playwright-core';
import type { WebMainWindowPage } from './WebMainWindowPage';

const PROJECTS_SECTION_TITLE = 'specViewer.sidebar.title';

/** The Spec viewer workspace: its projects in the side bar and the dashboard. */
export class WebSpecViewerPage {
  constructor(private readonly mainWindow: WebMainWindowPage) {}

  /** Opens the workspace file the app was started with, turning the Spec viewer on as it asks. */
  async openWorkspaceFile(workspaceName: string): Promise<void> {
    const confirmation = this.mainWindow.workspaceFileConfirmation(workspaceName);
    await confirmation.getByRole('button', { name: 'Turn On Spec viewer and Open', exact: true }).click();
  }

  /** An entry of the projects section: the dashboard, a change or a feature. */
  projectItem(name: string): Locator {
    return this.mainWindow.treeItem(PROJECTS_SECTION_TITLE, name);
  }

  hasFoldersSection(): Promise<boolean> {
    return this.mainWindow.sidebarSection('explorer.folders.title').isVisible();
  }

  dashboardRow(changeName: string): Locator {
    return this.mainWindow.page.locator('tr', {
      has: this.mainWindow.page.locator('th', { hasText: new RegExp(String.raw`^\s*${changeName}\s*$`) }),
    });
  }

  async dashboardRowText(changeName: string): Promise<string> {
    return (await this.dashboardRow(changeName).innerText()).replace(/\s+/g, ' ');
  }
}
