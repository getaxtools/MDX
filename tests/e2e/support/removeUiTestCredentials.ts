import { execFileSync } from 'node:child_process';

/** What the UI test app's credential names start with; the user's own start with `getaxtools.MDX/`. */
const UI_TEST_TARGET_PREFIX = 'getaxtools.MDX.uitest/';
const TARGET_LINE = /Target:\s*\S*?target=(\S+)/;

export function uiTestCredentialTargets(cmdkeyListOutput: string): string[] {
  return cmdkeyListOutput
    .split(/\r?\n/)
    .map((line) => TARGET_LINE.exec(line)?.[1])
    .filter((target): target is string => target?.startsWith(UI_TEST_TARGET_PREFIX) === true);
}

function removeUiTestCredentials(): void {
  if (process.platform !== 'win32') return;
  try {
    const listed = execFileSync('cmdkey', ['/list'], { encoding: 'utf8' });
    for (const target of uiTestCredentialTargets(listed)) {
      execFileSync('cmdkey', [`/delete:${target}`], { stdio: 'ignore' });
    }
  } catch {
    // A credential left behind is only a leftover of a test, never the user's.
  }
}

/** Vitest global setup: the UI test app's remembered keys are removed before and after the suite. */
export default function setup(): () => void {
  removeUiTestCredentials();
  return removeUiTestCredentials;
}
