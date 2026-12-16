import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { WebMainWindowPage } from '../../pages/WebMainWindowPage';
import { WebApp } from '../../support/WebApp';

const DOCUMENT = 'clipboard.md';
const ONE_PIXEL_PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

describe('the clipboard probe of the browser harness', () => {
  let app: WebApp;
  let mainWindow: WebMainWindowPage;

  beforeEach(async () => {
    app = await WebApp.launch({ writtenDocuments: { [DOCUMENT]: '# Clipboard\n' } });
    mainWindow = new WebMainWindowPage(app.page);
    await mainWindow.waitForDocumentHeading('Clipboard');
  });

  afterEach(async () => {
    await app.quit();
  });

  it('starts with an empty clipboard', async () => {
    expect(await app.clipboard()).toEqual({ text: '', html: '' });
  });

  it('keeps what a test puts on the clipboard, a part at a time', async () => {
    await app.setClipboard({ text: 'plain' });
    await app.setClipboard({ html: '<b>rich</b>' });

    expect(await app.clipboard()).toEqual({ text: 'plain', html: '<b>rich</b>' });
  });

  it('shows the text the app copies', async () => {
    await mainWindow.openContextMenuOn(mainWindow.tab(DOCUMENT));

    await mainWindow.chooseMenuItem('paths.copyPath');

    await expect
      .poll(async () => (await app.clipboard()).text)
      .toBe(String.raw`C:\MdxTest\documents\clipboard.md`);
  });

  it('reads the text the page puts on the browser clipboard itself', async () => {
    await app.page.evaluate(() => navigator.clipboard.writeText('written by the page'));

    expect(await app.browserClipboardText()).toBe('written by the page');
  });

  it('hands the text a test put on the clipboard to the app', async () => {
    await app.setClipboard({ text: 'Pasted text' });
    await mainWindow.startEditing();

    await mainWindow.runCommandFromPalette('Paste as Plain Text');

    await mainWindow.waitForUnsavedTab(DOCUMENT);
    expect(await mainWindow.editorText()).toContain('Pasted text');
  });

  it('pastes text, HTML and a picture into the focused element', async () => {
    await mainWindow.startEditing();
    const received = app.page.evaluate(
      () =>
        new Promise<{ types: string[]; text: string; html: string; pictureTypes: string[] }>((resolve) => {
          document.addEventListener(
            'paste',
            (event) => {
              const data = event.clipboardData;
              resolve({
                types: [...(data?.types ?? [])].sort(),
                text: data?.getData('text/plain') ?? '',
                html: data?.getData('text/html') ?? '',
                pictureTypes: [...(data?.files ?? [])].map((file) => file.type),
              });
            },
            { once: true },
          );
        }),
    );

    await mainWindow.pasteIntoFocusedElement({
      text: 'plain',
      html: '<i>rich</i>',
      pictureBytes: ONE_PIXEL_PNG,
    });

    expect(await received).toEqual({
      types: ['Files', 'text/html', 'text/plain'],
      text: 'plain',
      html: '<i>rich</i>',
      pictureTypes: ['image/png'],
    });
  });
});
