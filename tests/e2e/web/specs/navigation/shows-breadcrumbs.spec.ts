import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { WebMainWindowPage } from '../../pages/WebMainWindowPage';
import { findAccessibilityViolations } from '../../support/findAccessibilityViolations';
import { WebApp } from '../../support/WebApp';

describe('breadcrumbs', () => {
  let app: WebApp;

  beforeEach(async () => {
    app = await WebApp.launch({ documentFileNames: ['release-notes.md'] });
    await new WebMainWindowPage(app.page).waitForDocumentHeading('Release notes');
  });

  afterEach(async () => {
    await app.quit();
  });

  it('shows the folder and the document, and jumps to a heading from the heading list', async () => {
    const trail = app.page.getByRole('navigation', { name: 'Breadcrumbs' });
    expect(await trail.innerText()).toContain('documents');
    expect(await trail.innerText()).toContain('release-notes.md');

    await trail.locator('button[aria-haspopup="menu"]').first().click();
    await app.page.getByRole('menu').getByRole('menuitem', { name: 'Version 1.0', exact: true }).click();

    await expect
      .poll(() => app.page.evaluate(() => document.activeElement?.textContent.trim()))
      .toBe('Version 1.0');
    expect(await findAccessibilityViolations(app.page)).toEqual([]);
  });
});
