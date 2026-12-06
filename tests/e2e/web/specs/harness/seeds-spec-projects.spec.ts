import { afterEach, describe, expect, it } from 'vitest';
import { WebMainWindowPage } from '../../pages/WebMainWindowPage';
import { WebSpecViewerPage } from '../../pages/WebSpecViewerPage';
import { WebApp, type SpecProjectFixture } from '../../support/WebApp';

const PLANS_FILE = {
  fileName: 'plans.mdxworkspace',
  contents: { format: 'mdx-workspace', formatVersion: 1, name: 'Plans', kind: 'specViewer', roots: ['.'] },
};
const CHANGE_TASKS = 'openspec/changes/add-pins/tasks.md';

describe('the spec project seed of the browser harness', () => {
  let app: WebApp;
  let specViewer: WebSpecViewerPage;

  afterEach(async () => {
    await app.quit();
  });

  async function launchPlans(specProjectFixture: SpecProjectFixture): Promise<void> {
    app = await WebApp.launch({ workspaceFile: PLANS_FILE, specProjectFixture });
    specViewer = new WebSpecViewerPage(new WebMainWindowPage(app.page));
    await specViewer.openWorkspaceFile('Plans');
  }

  it('lists the changes of a change-based project with their task progress', async () => {
    await launchPlans('change-based');

    await expect
      .poll(() => specViewer.projectItem('add-pins').getAttribute('aria-label'))
      .toBe('add-pins, 1 of 2 tasks done');
  });

  it('lists the features of a feature-numbered project', async () => {
    await launchPlans('feature-numbered');

    await specViewer.projectItem('001-photo-albums').waitFor();
  });

  it('opens a file of the project as a document', async () => {
    await launchPlans('change-based');
    const mainWindow = new WebMainWindowPage(app.page);
    await specViewer.projectItem('add-pins').click();
    await mainWindow.waitForActiveTab('Change: add-pins');

    await app.page.getByRole('button', { name: 'Spec delta: tabs' }).click();

    await mainWindow.waitForActiveTab('spec.md');
  });

  it('shows what another program wrote only once the app is told of it', async () => {
    await launchPlans('change-based');
    const change = specViewer.projectItem('add-pins');
    await change.waitFor();

    await app.writeSpecProjectFile(
      CHANGE_TASKS,
      '- [x] 1.1 Add the command\n- [x] 1.2 Keep pinned tabs first\n',
    );
    expect(await change.getAttribute('aria-label')).toBe('add-pins, 1 of 2 tasks done');
    await app.reportSpecProjectChange();

    await expect.poll(() => change.getAttribute('aria-label')).toBe('add-pins, 2 of 2 tasks done');
  });
});
