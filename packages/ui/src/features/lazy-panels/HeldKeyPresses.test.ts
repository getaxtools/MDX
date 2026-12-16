import { afterEach, describe, expect, it, vi } from 'vitest';
import { HeldKeyPresses } from './HeldKeyPresses';

function press(key: string, init: KeyboardEventInit = {}): boolean {
  const target = document.activeElement ?? document.body;
  return target.dispatchEvent(
    new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init }),
  );
}

function searchField(): HTMLInputElement {
  const field = document.createElement('input');
  field.setAttribute('aria-label', 'Search');
  document.body.append(field);
  return field;
}

describe('HeldKeyPresses', () => {
  afterEach(() => {
    document.body.replaceChildren();
  });

  it('keeps keys pressed while a panel loads from the page underneath', () => {
    const pageKeys = vi.fn();
    document.addEventListener('keydown', pageKeys);
    const heldKeys = new HeldKeyPresses();

    heldKeys.hold();
    press('a');
    press('Escape');
    heldKeys.release();

    expect(pageKeys).not.toHaveBeenCalled();
    document.removeEventListener('keydown', pageKeys);
  });

  it('types the held characters into the field the panel focused', () => {
    const heldKeys = new HeldKeyPresses();
    heldKeys.hold();
    press('a');
    press('B', { shiftKey: true });
    press('c');
    press('Backspace');
    const field = searchField();
    const typed = vi.fn();
    field.addEventListener('input', typed);
    field.focus();

    heldKeys.replay();

    expect(field.value).toBe('aB');
    expect(typed).toHaveBeenCalledTimes(4);
  });

  it('plays held keys such as Escape to the panel once', () => {
    const heldKeys = new HeldKeyPresses();
    heldKeys.hold();
    press('Escape');
    const field = searchField();
    const panelKeys = vi.fn();
    field.addEventListener('keydown', (event) => {
      panelKeys(event.key);
    });
    field.focus();

    heldKeys.replay();
    heldKeys.replay();

    expect(panelKeys.mock.calls).toEqual([['Escape']]);
  });

  it('leaves a character the panel handled itself untyped', () => {
    const heldKeys = new HeldKeyPresses();
    heldKeys.hold();
    press('k');
    const field = searchField();
    field.addEventListener('keydown', (event) => {
      event.preventDefault();
    });
    field.focus();

    heldKeys.replay();

    expect(field.value).toBe('');
  });

  it('lets app shortcuts and typing in an input method through', () => {
    const heldKeys = new HeldKeyPresses();
    heldKeys.hold();

    expect(press('p', { ctrlKey: true, shiftKey: true })).toBe(true);
    expect(press('a', { isComposing: true })).toBe(true);
    expect(press('Shift', { shiftKey: true })).toBe(true);
    expect(press('a')).toBe(false);
    heldKeys.release();
  });

  it('holds editing shortcuts such as paste, so they never reach the page', () => {
    const heldKeys = new HeldKeyPresses();
    heldKeys.hold();

    for (const key of ['v', 'X', 'z', 'y', 'a', 'Backspace', 'Delete']) {
      expect(press(key, { ctrlKey: true })).toBe(false);
    }
    expect(press('v', { metaKey: true })).toBe(false);
    expect(press('Insert', { shiftKey: true })).toBe(false);
    expect(press('Delete', { shiftKey: true })).toBe(false);
    heldKeys.release();
  });

  it('stops at the first key it cannot reproduce and drops the rest', () => {
    const heldKeys = new HeldKeyPresses();
    heldKeys.hold();
    for (const key of ['a', 'Tab', 'b']) press(key);
    const field = searchField();
    const panelKeys = vi.fn();
    field.addEventListener('keydown', (event) => {
      panelKeys(event.key);
    });
    field.focus();

    heldKeys.replay();

    expect(field.value).toBe('a');
    expect(panelKeys.mock.calls).toEqual([['a']]);
  });

  it('does not play Enter or a held paste into the panel', () => {
    const heldKeys = new HeldKeyPresses();
    heldKeys.hold();
    press('a');
    press('Enter');
    press('v', { ctrlKey: true });
    const field = searchField();
    const panelKeys = vi.fn();
    field.addEventListener('keydown', (event) => {
      panelKeys(event.key);
    });
    field.focus();

    heldKeys.replay();

    expect(panelKeys.mock.calls).toEqual([['a']]);
  });

  it('drops the held keys and stops holding when the page is clicked', () => {
    const heldKeys = new HeldKeyPresses();
    heldKeys.hold();
    press('a');
    document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    const field = searchField();
    field.focus();

    heldKeys.replay();

    expect(field.value).toBe('');
    expect(press('b')).toBe(true);
  });

  it('stops holding keys once released', () => {
    const heldKeys = new HeldKeyPresses();
    heldKeys.hold();
    press('a');
    heldKeys.release();
    const field = searchField();
    field.focus();

    heldKeys.replay();

    expect(press('b')).toBe(true);
    expect(field.value).toBe('');
  });
});
