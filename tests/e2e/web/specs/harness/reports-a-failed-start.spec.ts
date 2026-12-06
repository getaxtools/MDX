import { chromium, type Browser, type BrowserContext, type Page } from 'playwright-core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WebApp } from '../../support/WebApp';

/** A browser whose page throws, is refused a picture and then never says it has started. */
function browserWhoseAppFailsToStart(): Browser {
  let reportPageError: (error: Error) => void = () => undefined;
  let reportRefusal: (refusal: string) => void = () => undefined;
  const page = {
    on: (_event: string, listener: (error: Error) => void) => (reportPageError = listener),
    goto: () => {
      reportPageError(new Error('the app broke while starting'));
      reportRefusal('img-src http://mdx-elsewhere.invalid/pixel.png ');
      return Promise.resolve(null);
    },
    locator: () => ({ waitFor: () => Promise.reject(new Error('the app did not start in time')) }),
  } as unknown as Page;
  const context = {
    setDefaultTimeout: () => undefined,
    setDefaultNavigationTimeout: () => undefined,
    route: () => Promise.resolve(),
    on: () => undefined,
    exposeFunction: (_name: string, receive: (refusal: string) => void) => {
      reportRefusal = receive;
      return Promise.resolve();
    },
    addInitScript: () => Promise.resolve(),
    newPage: () => Promise.resolve(page),
    close: () => Promise.resolve(),
  } as unknown as BrowserContext;
  return { newContext: () => Promise.resolve(context), close: () => Promise.resolve() } as unknown as Browser;
}

describe('a harness page that fails to start', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('fails the launch with the page errors and refusals it collected', async () => {
    vi.spyOn(chromium, 'launch').mockResolvedValue(browserWhoseAppFailsToStart());

    const launch = WebApp.launch();

    await expect(launch).rejects.toThrow(
      /did not start in time[\s\S]*the app broke while starting[\s\S]*policy: img-src/,
    );
  });
});
