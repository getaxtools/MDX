import { describe, expect, it } from 'vitest';
import { WebApp } from '../../support/WebApp';

const OTHER_ORIGIN = 'http://mdx-elsewhere.invalid/';

async function requestPicture(app: WebApp, address: string): Promise<void> {
  await app.page.evaluate(
    (url) =>
      new Promise((settled) => {
        const picture = new Image();
        picture.addEventListener('error', settled);
        picture.addEventListener('load', settled);
        picture.src = url;
      }),
    address,
  );
}

describe('the request record of the browser harness', () => {
  async function launchShownApp(): Promise<WebApp> {
    const app = await WebApp.launch();
    await app.page.locator('main p').first().waitFor();
    return app;
  }

  it('lists the files the page loaded to start', async () => {
    const app = await launchShownApp();
    const urls = app.loadedUrls();

    expect(urls.some((url) => url.endsWith('.js'))).toBe(true);
    expect(app.loadedUrlsOutsideTheApp()).toEqual([]);
    await app.quit();
  });

  it('adds a request the page makes later', async () => {
    const app = await launchShownApp();
    const address = new URL('/made-later.png', app.page.url()).href;

    await requestPicture(app, address);

    expect(app.loadedUrls()).toContain(address);
    expect(app.loadedUrlsOutsideTheApp()).toEqual([]);
    await app.quit();
  });

  it('names a request to elsewhere, which also fails the test', async () => {
    const app = await launchShownApp();
    await app.page.goto(OTHER_ORIGIN).catch(() => undefined);

    expect(app.loadedUrlsOutsideTheApp()).toEqual([OTHER_ORIGIN]);
    await expect(app.quit()).rejects.toThrow('request outside the harness');
  });

  it('starts a restarted app with a record of its own', async () => {
    let app = await launchShownApp();
    await requestPicture(app, new URL('/made-before.png', app.page.url()).href);

    app = await app.restart();

    expect(app.loadedUrls().filter((url) => url.endsWith('/made-before.png'))).toEqual([]);
    await app.quit();
  });
});
