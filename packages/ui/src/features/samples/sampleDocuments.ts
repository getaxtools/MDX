import type { MessageKey, Translator } from '@mdx/i18n';

export const SAMPLE_IDS = ['markdownBasics', 'extendedSyntax', 'math'] as const;

export type SampleId = (typeof SAMPLE_IDS)[number];

export const SAMPLE_NAME_KEYS: Readonly<Record<SampleId, MessageKey>> = {
  markdownBasics: 'menu.help.samples.markdownBasics',
  extendedSyntax: 'menu.help.samples.extendedSyntax',
  math: 'menu.help.samples.math',
};

// Each sample is a chunk of its own, read only when it is opened.
const SAMPLE_TEXTS: Readonly<Record<SampleId, () => Promise<{ readonly default: string }>>> = {
  markdownBasics: () => import('./markdown-basics.md?raw'),
  extendedSyntax: () => import('./extended-syntax.md?raw'),
  math: () => import('./math.md?raw'),
};

export async function loadSampleText(sample: SampleId): Promise<string> {
  return (await SAMPLE_TEXTS[sample]()).default;
}

export function sampleDocumentName(sample: SampleId, translator: Translator): string {
  return translator.translate('samples.documentName', {
    name: translator.translate(SAMPLE_NAME_KEYS[sample]),
  });
}
