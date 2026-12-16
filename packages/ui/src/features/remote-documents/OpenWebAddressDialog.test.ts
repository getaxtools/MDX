import { createTranslator } from '@mdx/i18n';
import { render, screen } from '@testing-library/svelte';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import OpenWebAddressDialog from './OpenWebAddressDialog.svelte';

function renderDialog() {
  const onCommand = vi.fn();
  const onClose = vi.fn();
  render(OpenWebAddressDialog, { translator: createTranslator(), onCommand, onClose });
  return { onCommand, onClose, input: screen.getByRole('textbox', { name: 'Web address' }) };
}

const problemText = () => screen.getByRole('alert').textContent.trim();
const previewText = () => screen.getByTestId('web-address-preview').textContent.trim();

describe('OpenWebAddressDialog', () => {
  it('opens in the shared frame with the address focused, Cancel and Open in the footer', () => {
    const { input } = renderDialog();
    const close = screen.getByRole('button', { name: 'Close' });

    expect(screen.getByRole('dialog', { name: 'Open Web Address' })).toBeTruthy();
    expect(document.activeElement).toBe(input);
    expect(close.closest('header')).not.toBeNull();
    expect(screen.getAllByRole('button').map((button) => button.textContent.trim())).toEqual([
      '',
      'Cancel',
      'Open',
    ]);
  });

  it('sends the trimmed address when Enter is pressed', async () => {
    const { onCommand, input } = renderDialog();

    await userEvent.type(input, '  https://example.org/docs/guide.md {Enter}');

    expect(onCommand).toHaveBeenCalledExactlyOnceWith({
      kind: 'openWebAddress',
      address: 'https://example.org/docs/guide.md',
    });
  });

  it('opens the address with the Open button', async () => {
    const { onCommand, input } = renderDialog();

    await userEvent.type(input, 'https://example.org/docs/guide.md');
    await userEvent.click(screen.getByRole('button', { name: 'Open' }));

    expect(onCommand).toHaveBeenCalledWith({
      kind: 'openWebAddress',
      address: 'https://example.org/docs/guide.md',
    });
  });

  it('cancel the dialog', async () => {
    const { onCommand, onClose, input } = renderDialog();
    await userEvent.type(input, 'https://example.org/docs/guide.md');

    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await userEvent.keyboard('{Escape}');

    expect(onClose).toHaveBeenCalled();
    expect(onCommand).not.toHaveBeenCalled();
  });

  it('shows the raw file address a GitHub file page will be fetched from', async () => {
    const { input } = renderDialog();

    await userEvent.type(input, 'https://github.com/owner/repo/blob/main/docs/intro.md');

    expect(previewText()).toBe('Will open https://github.com/owner/repo/raw/main/docs/intro.md');
    expect(problemText()).toBe('');
    expect(input.getAttribute('aria-invalid')).toBe('false');
  });

  it('repository home with a readme: shows both README addresses that will be tried', async () => {
    const { input } = renderDialog();

    await userEvent.type(input, 'https://github.com/owner/repo');

    expect(previewText()).toBe(
      'Will open https://github.com/owner/repo/raw/HEAD/README.md, ' +
        'or https://github.com/owner/repo/raw/HEAD/readme.md if that is not found',
    );
  });

  it('says why a plain http address is refused as it is typed, and does not open it', async () => {
    const { onCommand, input } = renderDialog();

    await userEvent.type(input, 'http://example.org/README.md{Enter}');

    expect(problemText()).toBe('Only secure (https) addresses can be opened.');
    expect(input.getAttribute('aria-invalid')).toBe('true');
    expect(screen.queryByTestId('web-address-preview')).toBeNull();
    expect(onCommand).not.toHaveBeenCalled();
  });

  it('says why an address with sign-in details is refused, and does not open it', async () => {
    const { onCommand, input } = renderDialog();

    await userEvent.type(input, 'https://user:secret@example.org/README.md{Enter}');

    expect(problemText()).toBe('Addresses with sign-in details are not supported.');
    expect(onCommand).not.toHaveBeenCalled();
  });

  it('says an address is needed only once Open is tried on an empty field', async () => {
    const { onCommand } = renderDialog();
    expect(problemText()).toBe('');

    await userEvent.keyboard('{Enter}');

    expect(problemText()).toBe('Enter a web address that starts with https://.');
    expect(onCommand).not.toHaveBeenCalled();
  });

  it.each(['https://', 'HTTPS://'])('shows no problem while %s is typed key by key', async (prefix) => {
    const { input } = renderDialog();

    for (const key of prefix) {
      await userEvent.type(input, key);
      expect(problemText()).toBe('');
      expect(input.getAttribute('aria-invalid')).toBe('false');
    }
  });

  it('says what is wrong with a bare https:// once Open is tried', async () => {
    const { onCommand, input } = renderDialog();

    await userEvent.type(input, ' https:// {Enter}');

    expect(problemText()).toBe('That is not a web address MDX can open.');
    expect(input.getAttribute('aria-invalid')).toBe('true');
    expect(onCommand).not.toHaveBeenCalled();
  });

  it('says an address that cannot be read is not a web address', async () => {
    renderDialog();

    await userEvent.keyboard('https://exa mple.org/README.md');

    expect(problemText()).toBe('That is not a web address MDX can open.');
  });
});
