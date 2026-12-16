import { WORKSPACE_KINDS } from '@mdx/core';
import { render } from '@testing-library/svelte';
import { describe, expect, it } from 'vitest';
import KindPreview from './KindPreview.svelte';

function previewOf(kindId: (typeof WORKSPACE_KINDS)[number]['id']): HTMLElement {
  const { container } = render(KindPreview, { kindId });
  const preview = container.querySelector<HTMLElement>('[data-kind-preview]');
  if (!preview) throw new Error(`no preview drawn for ${kindId}`);
  return preview;
}

describe('KindPreview', () => {
  it('a kind preview is hidden from assistive technology', () => {
    for (const kind of WORKSPACE_KINDS) {
      expect(previewOf(kind.id).getAttribute('aria-hidden'), kind.id).toBe('true');
    }
  });

  it('each kind draws its own preview', () => {
    const pictures = WORKSPACE_KINDS.map((kind) => {
      const preview = previewOf(kind.id);
      expect(preview.dataset.kindPreview).toBe(kind.id);
      return preview.innerHTML;
    });

    expect(new Set(pictures).size).toBe(WORKSPACE_KINDS.length);
  });

  it('the markdown viewer preview draws a document with a code block', () => {
    const preview = previewOf('markdownViewer');

    expect(preview.querySelector('.document .code')).not.toBeNull();
    expect(preview.querySelector('.note-list, .check-row')).toBeNull();
  });

  it('the notes preview draws a note list beside an open note', () => {
    const preview = previewOf('notes');

    expect(preview.querySelectorAll('.note-list .sheet')).toHaveLength(3);
    expect(preview.querySelector('.note .tags')).not.toBeNull();
    expect(preview.querySelector('.code, .check-row')).toBeNull();
  });

  it('the spec viewer preview draws a checklist with two items ticked', () => {
    const preview = previewOf('specViewer');

    expect(preview.querySelectorAll('.check-row')).toHaveLength(4);
    expect(preview.querySelectorAll('.box.checked svg')).toHaveLength(2);
    expect(preview.querySelector('.code, .note-list')).toBeNull();
  });
});
