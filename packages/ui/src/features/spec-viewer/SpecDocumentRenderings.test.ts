import { createTranslator } from '@mdx/i18n';
import { InMemorySpecProjects } from '@mdx/platform';
import { describe, expect, it } from 'vitest';
import { SpecDocumentRenderings } from './SpecDocumentRenderings';
import { SpecViewerActions } from './SpecViewerActions';

const ROOT = 'C:\\Projects\\shop';
const SPEC = {
  canonicalKey: 'c:\\projects\\shop\\openspec\\specs\\tabs\\spec.md',
  displayPath: 'C:\\Projects\\shop\\openspec\\specs\\tabs\\spec.md',
  fileName: 'spec.md',
};

describe('SpecDocumentRenderings', () => {
  it('lets go of the prepared rendering and its scan when cleared', async () => {
    const specProjects = new InMemorySpecProjects({
      [ROOT]: { files: { 'openspec/specs/tabs/spec.md': '# tabs' } },
    });
    const actions = new SpecViewerActions({ specProjects, onChange: () => undefined });
    await actions.show([ROOT]);
    const renderings = new SpecDocumentRenderings({
      translator: createTranslator(),
      readText: (rootPath, relativePath) => actions.readProjectText(rootPath, relativePath),
      outlineOf: () => [],
    });
    await renderings.prepare(SPEC, actions.view());
    expect(renderings.version()).toBeDefined();

    renderings.clear();

    expect(renderings.version()).toBeUndefined();
    expect(renderings.needsPreparing(SPEC, undefined)).toBe(false);
  });
});
