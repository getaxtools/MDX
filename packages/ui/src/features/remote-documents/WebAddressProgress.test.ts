import { createTranslator } from '@mdx/i18n';
import { render, screen } from '@testing-library/svelte';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import WebAddressProgress from './WebAddressProgress.svelte';

describe('WebAddressProgress', () => {
  it('user cancels', async () => {
    const onCommand = vi.fn();
    render(WebAddressProgress, {
      address: 'https://example.org/docs/guide.md',
      translator: createTranslator(),
      onCommand,
    });

    expect(screen.getByRole('status').textContent).toContain('Opening https://example.org/docs/guide.md…');
    expect(screen.getByRole('progressbar')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));

    expect(onCommand).toHaveBeenCalledExactlyOnceWith({ kind: 'cancelWebAddressOpen' });
  });
});
