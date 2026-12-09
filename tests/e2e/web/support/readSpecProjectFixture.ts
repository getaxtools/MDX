import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

const FIXTURE_PROJECTS_FOLDER = join(
  import.meta.dirname,
  '..',
  '..',
  '..',
  'fixtures',
  'spec-projects',
  'ui',
);

/** The text of every file of a fixture project, by its path below the project with `/` between parts. */
export function readSpecProjectFixture(fixtureName: string): Record<string, string> {
  const projectFolder = join(FIXTURE_PROJECTS_FOLDER, fixtureName);
  const entries = readdirSync(projectFolder, { recursive: true, withFileTypes: true });
  return Object.fromEntries(
    entries
      .filter((entry) => entry.isFile())
      .map((entry) => {
        const file = join(entry.parentPath, entry.name);
        return [relative(projectFolder, file).replaceAll(sep, '/'), readFileSync(file, 'utf8')];
      }),
  );
}
