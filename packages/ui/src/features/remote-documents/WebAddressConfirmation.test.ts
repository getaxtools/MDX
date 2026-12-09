import { createTranslator } from '@mdx/i18n';
import { fireEvent, render, screen } from '@testing-library/svelte';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import WebAddressConfirmation from './WebAddressConfirmation.svelte';

function renderBar(address: string) {
  const onCommand = vi.fn();
  const translator = createTranslator();
  const { rerender } = render(WebAddressConfirmation, { address, translator, onCommand });
  return {
    onCommand,
    shownAddress: () => screen.getByTestId('web-address-to-confirm').textContent,
    showAddress: (next: string) => rerender({ address: next, translator, onCommand }),
  };
}

const openButton = () => screen.getByRole('button', { name: 'Open' });

describe('WebAddressConfirmation', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('command-line address: shows the full address with Open and Cancel', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const address = `https://docs.example.org/${'long-folder/'.repeat(20)}guide.md?ref=main#setup`;
    const { onCommand, shownAddress } = renderBar(address);
    await vi.advanceTimersByTimeAsync(500);

    expect(screen.getByRole('region', { name: 'Open a web address?' })).toBeTruthy();
    expect(shownAddress()).toBe(address);
    await userEvent.click(screen.getByRole('button', { name: 'Open' }));
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));

    expect(onCommand.mock.calls).toEqual([
      [{ kind: 'confirmWebAddress', address }],
      [{ kind: 'declineWebAddress', address }],
    ]);
  });

  it('shows the address as text, never as markup', () => {
    const { shownAddress } = renderBar('https://docs.example.org/%3Cb%3Ebold.md');

    expect(document.querySelector('b')).toBeNull();
    expect(shownAddress()).toBe('https://docs.example.org/<b>bold.md');
  });

  it('keeps characters that could disguise the address encoded', () => {
    const { shownAddress } = renderBar('https://docs.example.org/%E2%80%AEdm.exe%E2%88%95guide.md');

    expect(shownAddress()).toBe('https://docs.example.org/%E2%80%AEdm.exe%E2%88%95guide.md');
  });

  it('Open does nothing until the address has been shown for a moment', async () => {
    vi.useFakeTimers();
    const { onCommand } = renderBar('https://docs.example.org/guide.md');

    await fireEvent.click(openButton());
    await vi.advanceTimersByTimeAsync(499);
    await fireEvent.click(openButton());
    expect(onCommand).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(1);
    await fireEvent.click(openButton());
    expect(onCommand.mock.calls).toEqual([
      [{ kind: 'confirmWebAddress', address: 'https://docs.example.org/guide.md' }],
    ]);
  });

  it('Open is inert again right after the address changes', async () => {
    vi.useFakeTimers();
    const { onCommand, showAddress } = renderBar('https://docs.example.org/guide.md');
    await vi.advanceTimersByTimeAsync(500);

    await showAddress('https://docs.example.org/other.md');
    await fireEvent.click(openButton());

    expect(onCommand).not.toHaveBeenCalled();
  });

  it('a held-down key does not press Open', async () => {
    vi.useFakeTimers();
    renderBar('https://docs.example.org/guide.md');
    await vi.advanceTimersByTimeAsync(500);

    expect(await fireEvent.keyDown(openButton(), { key: 'Enter', repeat: true })).toBe(false);
    expect(await fireEvent.keyDown(openButton(), { key: ' ', repeat: true })).toBe(false);
    expect(await fireEvent.keyDown(openButton(), { key: 'Enter' })).toBe(true);
  });

  it('announces the question politely without taking focus', async () => {
    const before = document.activeElement;
    renderBar('https://docs.example.org/guide.md');

    await vi.waitFor(() => {
      expect(screen.getByRole('status').textContent).toBe(
        'Open a web address? https://docs.example.org/guide.md',
      );
    });
    expect(document.activeElement).toBe(before);
  });
});
