import { fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LazyModule } from './LazyModule';
import LazyViewTestPanel from './LazyViewTestPanel.svelte';

function deferred<T>() {
  let resolve: (value: T) => void = () => undefined;
  let reject: (reason: unknown) => void = () => undefined;
  const promise = new Promise<T>((onResolve, onReject) => {
    resolve = onResolve;
    reject = onReject;
  });
  return { promise, resolve, reject };
}

describe('LazyView', () => {
  afterEach(() => {
    document.body.replaceChildren();
  });

  it('shows the panel once its code arrives', async () => {
    const code = deferred<string>();
    render(LazyViewTestPanel, { module: new LazyModule(() => code.promise), onFailed: vi.fn() });

    expect(screen.queryByRole('textbox')).toBeNull();
    code.resolve('Search');

    expect(await screen.findByRole('textbox', { name: 'Search' })).toBeTruthy();
  });

  it('shows a panel whose code is already loaded at once', async () => {
    const module = new LazyModule(() => Promise.resolve('Search'));
    await module.load();

    render(LazyViewTestPanel, { module, onFailed: vi.fn() });

    expect(screen.getByRole('textbox', { name: 'Search' })).toBeTruthy();
  });

  it('types keys pressed before the code arrives into the panel', async () => {
    const code = deferred<string>();
    render(LazyViewTestPanel, {
      module: new LazyModule(() => code.promise),
      shouldHoldKeys: true,
      onFailed: vi.fn(),
    });

    for (const key of ['a', 'b', 'o']) {
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
    }
    code.resolve('Search');

    const field = await screen.findByRole<HTMLInputElement>('textbox', { name: 'Search' });
    await waitFor(() => {
      expect(field.value).toBe('abo');
    });
  });

  it('keeps the page from taking a click while a dialog loads', async () => {
    const onPressedOutside = vi.fn();
    const { container } = render(LazyViewTestPanel, {
      module: new LazyModule(() => new Promise<string>(() => undefined)),
      isModal: true,
      onPressedOutside,
      onFailed: vi.fn(),
    });
    const cover = container.querySelector('[aria-busy="true"]');
    if (!cover) throw new Error('no cover while loading');

    const isPageFocusKept = !(await fireEvent.mouseDown(cover));
    await fireEvent.pointerDown(cover);

    expect(isPageFocusKept).toBe(true);
    expect(onPressedOutside).toHaveBeenCalledTimes(1);
  });

  it('takes focus off the page while a dialog loads and gives it back before the dialog shows', async () => {
    const opener = document.createElement('textarea');
    document.body.append(opener);
    opener.focus();
    const code = deferred<string>();
    render(LazyViewTestPanel, {
      module: new LazyModule(() => code.promise),
      shouldHoldKeys: true,
      isModal: true,
      onFailed: vi.fn(),
    });

    expect(document.activeElement?.getAttribute('aria-busy')).toBe('true');
    const focusOrder: string[] = [];
    opener.addEventListener('focus', () => focusOrder.push('opener'));
    code.resolve('Search');
    const field = await screen.findByRole('textbox', { name: 'Search' });
    focusOrder.push('dialog');

    expect(focusOrder).toEqual(['opener', 'dialog']);
    expect(document.activeElement).toBe(field);
  });

  it('gives focus back to the page when the load fails', async () => {
    const opener = document.createElement('textarea');
    document.body.append(opener);
    opener.focus();
    const onFailed = vi.fn();
    render(LazyViewTestPanel, {
      module: new LazyModule(() => Promise.reject(new Error('chunk missing'))),
      shouldHoldKeys: true,
      isModal: true,
      onFailed,
    });

    await waitFor(() => {
      expect(onFailed).toHaveBeenCalledTimes(1);
    });
    expect(document.activeElement).toBe(opener);
  });

  it('reports a failed load and stops holding keys', async () => {
    const onFailed = vi.fn();
    render(LazyViewTestPanel, {
      module: new LazyModule(() => Promise.reject(new Error('chunk missing'))),
      shouldHoldKeys: true,
      isModal: true,
      onFailed,
    });

    await waitFor(() => {
      expect(onFailed).toHaveBeenCalledTimes(1);
    });
    expect(document.querySelector('[aria-busy="true"]')).toBeNull();
    const isKeyLeftAlone = document.body.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'a', bubbles: true, cancelable: true }),
    );
    expect(isKeyLeftAlone).toBe(true);
  });
});
