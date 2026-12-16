import { describe, expect, it } from 'vitest';
import { findAccessibilityViolations } from '../../support/findAccessibilityViolations';
import { WebApp } from '../../support/WebApp';

const OTHER_ORIGIN = 'http://mdx-elsewhere.invalid/';

async function launchShownApp(): Promise<WebApp> {
  const app = await WebApp.launch();
  await app.page.locator('main p').first().waitFor();
  return app;
}

describe('the browser harness', () => {
  it('serves a production build under the app content security policy with a frozen prototype', async () => {
    const app = await launchShownApp();

    // A development build tags every element it makes with where it came from.
    const isDevelopmentBuild = await app.page.evaluate(
      () => '__svelte_meta' in (document.querySelector('main') ?? {}),
    );
    const isPrototypeFrozen = await app.page.evaluate(() => Object.isFrozen(Object.prototype));
    const policy = await app.page
      .locator('meta[http-equiv="Content-Security-Policy"]')
      .getAttribute('content');

    expect(isPrototypeFrozen).toBe(true);
    expect(policy).toContain("script-src 'self'");
    expect(isDevelopmentBuild).toBe(false);
    await app.quit();
  });

  it('fails a test whose page fetches from elsewhere, which the policy refuses', async () => {
    const app = await launchShownApp();

    await app.page.evaluate((address) => fetch(address).catch(() => undefined), OTHER_ORIGIN);

    await expect(app.quit()).rejects.toThrow('refused by the content security policy: connect-src');
  });

  it('fails a test whose page shows a picture from elsewhere', async () => {
    const app = await launchShownApp();

    await app.page.evaluate(
      (address) =>
        new Promise((settled) => {
          const picture = new Image();
          picture.addEventListener('error', settled);
          picture.src = address;
          document.body.append(picture);
        }),
      `${OTHER_ORIGIN}pixel.png`,
    );

    await expect(app.quit()).rejects.toThrow('refused by the content security policy: img-src');
  });

  it('fails a test whose page gains an inline handler of its own', async () => {
    const app = await launchShownApp();

    await app.page.evaluate(() => {
      document.body.setAttribute('onclick', 'other()');
    });

    await expect(app.quit()).rejects.toThrow('refused by the content security policy: script-src-attr');
  });

  it('fails a test whose page leaves for anything outside the harness', async () => {
    const app = await launchShownApp();

    await app.page.goto(OTHER_ORIGIN).catch(() => undefined);

    await expect(app.quit()).rejects.toThrow('request outside the harness');
  });

  it('reports an accessibility violation put into the page', async () => {
    const app = await launchShownApp();

    await app.page.evaluate(() => {
      document.body.append(document.createElement('img'));
    });

    const violations = await findAccessibilityViolations(app.page);
    expect(violations.map((violation) => violation.rule)).toContain('image-alt');
    await app.quit();
  });
});
