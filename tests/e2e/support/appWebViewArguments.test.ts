import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { APP_WEBVIEW_ARGUMENTS, withAppWebViewArguments } from './appWebViewArguments';

const APP_ARGUMENTS_SOURCE = new URL(
  '../../../apps/desktop/src-tauri/src/webview_arguments.rs',
  import.meta.url,
);

function stringListsOfTheApp(nameEnding: string): string[] {
  const source = readFileSync(APP_ARGUMENTS_SOURCE, 'utf8');
  const lists = [...source.matchAll(/const (\w+): \[&str; \d+\] = \[([^\]]*)\];/g)].filter(([, name]) =>
    name?.endsWith(nameEnding),
  );
  return lists.flatMap(([, , items]) =>
    [...(items ?? '').matchAll(/"([^"]*)"/g)].map(([, item]) => item ?? ''),
  );
}

describe('the webview arguments a test starts the app with', () => {
  it("match the app's own", () => {
    const disabledFeatures = stringListsOfTheApp('_DISABLED_FEATURES');
    const otherArguments = stringListsOfTheApp('_OTHER_ARGUMENTS');

    expect(disabledFeatures).toContain('msOneAuthWAM');
    expect(otherArguments).toContain('--disable-variations-seed-fetch');
    expect(APP_WEBVIEW_ARGUMENTS).toBe(
      [`--disable-features=${disabledFeatures.join(',')}`, ...otherArguments].join(' '),
    );
  });

  it("put a test's own arguments after the app's", () => {
    expect(withAppWebViewArguments('--js-flags=--expose-gc')).toBe(
      `${APP_WEBVIEW_ARGUMENTS} --js-flags=--expose-gc`,
    );
  });
});
