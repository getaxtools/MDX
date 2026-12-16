import { createTranslator } from '@mdx/i18n';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MainWindowPage } from '../../pages/MainWindowPage';
import { fixtureRequests, GUIDE_ADDRESS } from '../../pages/WebDocumentPage';
import { DesktopApp } from '../../support/DesktopApp';
import { TestWorkspace } from '../../support/TestWorkspace';

const translator = createTranslator();

describe('organisation turns web documents off', () => {
  let workspace: TestWorkspace;
  let app: DesktopApp;
  let mainWindow: MainWindowPage;

  beforeEach(async () => {
    workspace = TestWorkspace.create();
    app = await DesktopApp.launch({
      workspace,
      environment: { MDX_UI_TEST_TURN_OFF_WEB_DOCUMENTS: '1' },
    });
    mainWindow = new MainWindowPage(app.browser);
    await mainWindow.emptyStateText();
  });

  afterEach(async () => {
    await app.quit();
    workspace.remove();
  });

  it('policy on', async () => {
    await mainWindow.searchInCommandPalette('>Open');
    await mainWindow.waitForCommandPaletteOption(translator.translate('menu.file.openFolder'));
    expect(await optionNames()).not.toContainEqual(
      expect.stringContaining(translator.translate('menu.file.openWebAddress')),
    );

    await mainWindow.pressShortcut('Escape');
    await app.browser.$('[role="dialog"]').waitForExist({ reverse: true });
    await mainWindow.searchInCommandPalette(GUIDE_ADDRESS);
    await app.browser
      .$(
        `.//*[@role="dialog"]//*[normalize-space(.)="${translator.translate('palette.noDocuments')}" or normalize-space(.)="${translator.translate('palette.searching')}"]`,
      )
      .waitForExist();
    expect(await optionNames()).not.toContainEqual(
      expect.stringContaining(translator.translate('palette.openWebAddress')),
    );
    expect(fixtureRequests(workspace.profileFolder)).toEqual([]);
  });

  async function optionNames(): Promise<string[]> {
    const names: string[] = [];
    for (const option of await app.browser.$$('li[role="option"]').getElements()) {
      names.push(await option.getText());
    }
    return names;
  }
});
