import type { FormattingState } from '@mdx/editor';
import { createTranslator } from '@mdx/i18n';
import { fireEvent, render, screen, within } from '@testing-library/svelte';
import userEvent from '@testing-library/user-event';
import { tick } from 'svelte';
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import FormattingToolbar from './FormattingToolbar.svelte';

const PLAIN: FormattingState = { pressed: [], headingLevel: 0 };

function renderToolbar(formatting: FormattingState = PLAIN, editingMode: 'richText' | 'source' = 'richText') {
  const callbacks = { onRun: vi.fn(), onToggleEditingMode: vi.fn(), onReturnToEditor: vi.fn() };
  const props = { formatting, editingMode, translator: createTranslator(), ...callbacks };
  const { rerender } = render(FormattingToolbar, props);
  const toolbar = screen.getByRole('toolbar', { name: 'Formatting' });
  return { toolbar, props, rerender, ...callbacks };
}

function focusStandInEditorOnReturn(onReturnToEditor: ReturnType<typeof vi.fn>): HTMLElement {
  const editor = document.body.appendChild(document.createElement('textarea'));
  onTestFinished(() => editor.remove());
  onReturnToEditor.mockImplementation(() => editor.focus());
  return editor;
}

/** Lets the toolbar measure as if it were this wide, with every control 32 pixels wide. */
function layOutToolbarAt(widthPx: number): { resizeTo: (newWidthPx: number) => void } {
  let toolbarWidthPx = widthPx;
  const resizeCallbacks: (() => void)[] = [];
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(private readonly callback: () => void) {}
      observe() {
        resizeCallbacks.push(this.callback);
        this.callback();
      }
      disconnect() {
        return undefined;
      }
    },
  );
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(() => toolbarWidthPx);
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    const controls = this.querySelectorAll('button').length || 1;
    return new DOMRect(0, 0, controls * 32, 32);
  });
  return {
    resizeTo(newWidthPx) {
      toolbarWidthPx = newWidthPx;
      for (const callback of resizeCallbacks) callback();
    },
  };
}

describe('FormattingToolbar', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('one Tab stop and arrow keys move between controls', async () => {
    const { toolbar } = renderToolbar();
    const buttons = within(toolbar).getAllByRole('button');

    expect(buttons.filter((button) => button.tabIndex === 0)).toHaveLength(1);
    buttons[1]?.focus();
    await userEvent.keyboard('{ArrowRight}');

    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Italic' }));
    await userEvent.keyboard('{End}');
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Rich text' }));
  });

  it('leaves arrow keys with alt, ctrl or meta to the app shortcuts', () => {
    renderToolbar();
    const italicButton = screen.getByRole('button', { name: 'Italic' });
    italicButton.focus();

    const presses = ['altKey', 'ctrlKey', 'metaKey'].map((modifier) => {
      const press = new KeyboardEvent('keydown', {
        key: 'ArrowLeft',
        bubbles: true,
        cancelable: true,
        [modifier]: true,
      });
      italicButton.dispatchEvent(press);
      return press;
    });

    expect(presses.map((press) => press.defaultPrevented)).toEqual([false, false, false]);
    expect(document.activeElement).toBe(italicButton);
  });

  it("leaves home and a menu button's down arrow with ctrl to the app shortcuts", () => {
    renderToolbar();
    const headingButton = screen.getByRole('button', { name: /^Text style/ });
    headingButton.focus();

    const presses = ['Home', 'ArrowDown'].map((key) => {
      const press = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ctrlKey: true });
      headingButton.dispatchEvent(press);
      return press;
    });

    expect(presses.map((press) => press.defaultPrevented)).toEqual([false, false]);
    expect(document.activeElement).toBe(headingButton);
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('Escape returns focus to the editor with its selection', async () => {
    const { onReturnToEditor } = renderToolbar();
    screen.getByRole('button', { name: 'Bold' }).focus();

    await userEvent.keyboard('{Escape}');

    expect(onReturnToEditor).toHaveBeenCalledOnce();
  });

  it('click keeps the editor selection', async () => {
    const { onRun } = renderToolbar();
    const bold = screen.getByRole('button', { name: 'Bold' });

    const isPressAllowed = await fireEvent.mouseDown(bold);
    await fireEvent.click(bold);

    expect(isPressAllowed).toBe(false);
    expect(onRun).toHaveBeenCalledWith('bold');
  });

  it('tooltip names the shortcut', () => {
    renderToolbar();

    const bold = screen.getByRole('button', { name: 'Bold' });

    expect(bold.title).toBe('Bold (Ctrl+B)');
    expect(bold.getAttribute('aria-keyshortcuts')).toBe('Control+B');
  });

  it('pressed state follows the caret', async () => {
    const { props, rerender } = renderToolbar({ pressed: ['bold'], headingLevel: 2 });
    const bold = screen.getByRole('button', { name: 'Bold' });
    const pressedAtFirst = bold.getAttribute('aria-pressed');

    await rerender({ ...props, formatting: { pressed: ['italic'], headingLevel: 0 } });

    expect(pressedAtFirst).toBe('true');
    expect(bold.getAttribute('aria-pressed')).toBe('false');
    expect(screen.getByRole('button', { name: 'Italic' }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByRole('button', { name: 'Text style: Paragraph' })).toBeTruthy();
  });

  it('the heading menu names the level and sets it', async () => {
    const { onRun } = renderToolbar({ pressed: [], headingLevel: 2 });

    await userEvent.click(screen.getByRole('button', { name: 'Text style: Heading 2' }));
    await userEvent.click(screen.getByRole('menuitem', { name: /^Heading 3/ }));

    expect(onRun).toHaveBeenCalledWith('heading3');
  });

  it('the Math split button starts a formula of the last kind, or the kind chosen from its menu', async () => {
    const { onRun } = renderToolbar();

    await userEvent.click(screen.getByRole('button', { name: 'Math' }));
    await userEvent.click(screen.getByRole('button', { name: 'Formula kind' }));
    await userEvent.click(screen.getByRole('menuitem', { name: /^Display formula/ }));

    expect(onRun.mock.calls).toEqual([['formula'], ['displayMath']]);
  });

  it('the formula kinds name their shortcuts', async () => {
    renderToolbar();

    screen.getByRole('button', { name: 'Formula kind' }).focus();
    await userEvent.keyboard('{ArrowDown}');

    expect(screen.getByRole('menuitem', { name: /^Inline formula/ }).textContent).toContain('Alt+=');
    expect(screen.getByRole('menuitem', { name: /^Display formula/ }).textContent).toContain('Ctrl+Shift+M');
  });

  it('Escape in a menu opened from the keyboard returns the focus to its button', async () => {
    const { onReturnToEditor } = renderToolbar();
    focusStandInEditorOnReturn(onReturnToEditor);
    const formulaKind = screen.getByRole('button', { name: 'Formula kind' });
    formulaKind.focus();
    await userEvent.keyboard('{ArrowDown}');

    await userEvent.keyboard('{Escape}');

    expect(screen.queryByRole('menu')).toBeNull();
    expect(document.activeElement).toBe(formulaKind);
    expect(onReturnToEditor).not.toHaveBeenCalled();
  });

  it('a choice from a menu opened from the keyboard returns the focus to its button', async () => {
    const { onRun, onReturnToEditor } = renderToolbar();
    focusStandInEditorOnReturn(onReturnToEditor);
    const formulaKind = screen.getByRole('button', { name: 'Formula kind' });
    formulaKind.focus();
    await userEvent.keyboard('{ArrowDown}');

    await userEvent.keyboard('{Enter}');

    expect(onRun).toHaveBeenCalledOnce();
    expect(document.activeElement).toBe(formulaKind);
    expect(onReturnToEditor).not.toHaveBeenCalled();
  });

  it('a choice from a menu opened with the pointer returns to the editor once', async () => {
    const { onRun, onReturnToEditor } = renderToolbar();
    const editor = focusStandInEditorOnReturn(onReturnToEditor);
    await userEvent.click(screen.getByRole('button', { name: 'Formula kind' }));

    await userEvent.click(screen.getByRole('menuitem', { name: /^Inline formula/ }));

    expect(onRun).toHaveBeenCalledOnce();
    expect(document.activeElement).toBe(editor);
    expect(onReturnToEditor).toHaveBeenCalledOnce();
  });

  it('Escape in a menu opened with the pointer returns to the editor once', async () => {
    const { onReturnToEditor } = renderToolbar();
    const editor = focusStandInEditorOnReturn(onReturnToEditor);
    await userEvent.click(screen.getByRole('button', { name: 'Formula kind' }));

    await userEvent.keyboard('{Escape}');

    expect(screen.queryByRole('menu')).toBeNull();
    expect(document.activeElement).toBe(editor);
    expect(onReturnToEditor).toHaveBeenCalledOnce();
  });

  it('leaves the focus on another control it moves to from a menu opened from the keyboard', async () => {
    const { onReturnToEditor } = renderToolbar();
    focusStandInEditorOnReturn(onReturnToEditor);
    const controlOutsideToolbar = document.body.appendChild(document.createElement('button'));
    onTestFinished(() => controlOutsideToolbar.remove());
    screen.getByRole('button', { name: 'Formula kind' }).focus();
    await userEvent.keyboard('{ArrowDown}');

    controlOutsideToolbar.focus();
    await tick();

    expect(screen.queryByRole('menu')).toBeNull();
    expect(document.activeElement).toBe(controlOutsideToolbar);
    expect(onReturnToEditor).not.toHaveBeenCalled();
  });

  it('leaves the focus on another control it moves to from a menu opened with the pointer', async () => {
    const { onReturnToEditor } = renderToolbar();
    focusStandInEditorOnReturn(onReturnToEditor);
    const controlOutsideToolbar = document.body.appendChild(document.createElement('button'));
    onTestFinished(() => controlOutsideToolbar.remove());
    await userEvent.click(screen.getByRole('button', { name: 'Formula kind' }));

    controlOutsideToolbar.focus();
    await tick();

    expect(screen.queryByRole('menu')).toBeNull();
    expect(document.activeElement).toBe(controlOutsideToolbar);
    expect(onReturnToEditor).not.toHaveBeenCalled();
  });

  it('returns the focus to its button when the focus leaves a menu opened from the keyboard for no control', async () => {
    const { onReturnToEditor } = renderToolbar();
    focusStandInEditorOnReturn(onReturnToEditor);
    const formulaKind = screen.getByRole('button', { name: 'Formula kind' });
    formulaKind.focus();
    await userEvent.keyboard('{ArrowDown}');

    screen.getAllByRole('menuitem')[0]?.blur();
    await tick();

    expect(screen.queryByRole('menu')).toBeNull();
    expect(document.activeElement).toBe(formulaKind);
    expect(onReturnToEditor).not.toHaveBeenCalled();
  });

  it('the Image button names Ctrl+Shift+I and runs the picture command', async () => {
    const { onRun } = renderToolbar();
    const image = screen.getByRole('button', { name: 'Image' });

    await userEvent.click(image);

    expect(image.title).toBe('Image (Ctrl+Shift+I)');
    expect(onRun).toHaveBeenCalledWith('insertImage');
  });

  it('Rich text button reports the mode', async () => {
    const { props, rerender, onToggleEditingMode } = renderToolbar(PLAIN, 'richText');
    const richText = screen.getByRole('button', { name: 'Rich text' });
    const pressedInRichText = richText.getAttribute('aria-pressed');

    await rerender({ ...props, editingMode: 'source' });
    await userEvent.click(richText);

    expect(pressedInRichText).toBe('true');
    expect(richText.getAttribute('aria-pressed')).toBe('false');
    expect(onToggleEditingMode).toHaveBeenCalledOnce();
  });

  it('a narrow window moves groups from the right into More formatting', () => {
    layOutToolbarAt(300);

    renderToolbar();

    expect(screen.queryByRole('button', { name: 'Table' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Bold' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'More formatting' })).toBeTruthy();
  });

  it('islands overflow whole: a narrow window moves whole islands into More formatting', async () => {
    layOutToolbarAt(400);
    renderToolbar();

    const blocksIslandButtons = [
      'Quote',
      'Callout',
      'Code block',
      'Table',
      'Horizontal rule',
      'Image',
      'Math',
    ];
    const buttonsLeftInTheRow = blocksIslandButtons.filter((name) => screen.queryByRole('button', { name }));
    await userEvent.click(screen.getByRole('button', { name: 'More formatting' }));
    const menuItemNames = screen
      .getAllByRole('menuitem')
      .concat(screen.getAllByRole('menuitemcheckbox'))
      .map((item) => item.textContent);

    expect(buttonsLeftInTheRow).toEqual([]);
    expect(screen.getByRole('button', { name: 'Task list' })).toBeTruthy();
    for (const name of ['Quote', 'Callout', 'Code block', 'Table', 'Horizontal rule', 'Image', 'Math']) {
      expect(menuItemNames.some((itemName) => itemName.startsWith(name))).toBe(true);
    }
  });

  it('counts the gaps between islands and the row padding when deciding what fits', () => {
    layOutToolbarAt(340);
    const computedStyleOf = globalThis.getComputedStyle.bind(globalThis);
    vi.spyOn(globalThis, 'getComputedStyle').mockImplementation((element) =>
      element.getAttribute('role') === 'toolbar'
        ? ({
            columnGap: '8px',
            paddingInlineStart: '12px',
            paddingInlineEnd: '8px',
            direction: 'ltr',
            getPropertyValue: () => '',
          } as unknown as CSSStyleDeclaration)
        : computedStyleOf(element),
    );

    renderToolbar();

    expect(screen.getByRole('button', { name: 'Bold' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Task list' })).toBeNull();
  });

  it('pressed bold in a contrast theme reports pressed', () => {
    renderToolbar({ pressed: ['bold'], headingLevel: 0 });

    expect(screen.getByRole('button', { name: 'Bold' }).getAttribute('aria-pressed')).toBe('true');
  });

  it('More formatting runs the same commands with the same states', async () => {
    layOutToolbarAt(300);
    const { onRun } = renderToolbar({ pressed: ['quote'], headingLevel: 0 });

    await userEvent.click(screen.getByRole('button', { name: 'More formatting' }));
    expect(screen.getByRole('menuitem', { name: /^Display formula/ })).toBeTruthy();
    expect(screen.getByRole('menuitemcheckbox', { name: /^Quote/ }).getAttribute('aria-checked')).toBe(
      'true',
    );
    expect(screen.getByRole('menuitemcheckbox', { name: /^Rich text/ }).getAttribute('aria-checked')).toBe(
      'true',
    );
    await userEvent.click(screen.getByRole('menuitem', { name: /^Table/ }));

    expect(onRun).toHaveBeenCalledWith('table');
  });

  it('More formatting stays expanded and follows the formatting when it changes under the menu', async () => {
    layOutToolbarAt(300);
    const { props, rerender } = renderToolbar(PLAIN);
    const moreButton = screen.getByRole('button', { name: 'More formatting' });
    await userEvent.click(moreButton);

    await rerender({ ...props, formatting: { pressed: ['quote'], headingLevel: 0 } });

    expect(moreButton.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByRole('menuitemcheckbox', { name: /^Quote/ }).getAttribute('aria-checked')).toBe(
      'true',
    );
  });

  it('keeps the focus on its menu item when the formatting changes under More formatting', async () => {
    layOutToolbarAt(300);
    const { props, rerender } = renderToolbar(PLAIN);
    screen.getByRole('button', { name: 'More formatting' }).focus();
    await userEvent.keyboard('{ArrowDown}');
    await userEvent.keyboard('{ArrowDown}');
    const focusedItem = document.activeElement;

    await rerender({ ...props, formatting: { pressed: ['quote'], headingLevel: 0 } });

    expect(focusedItem?.getAttribute('role')).toMatch(/^menuitem/);
    expect(document.activeElement).toBe(focusedItem);
  });

  it('closes More formatting and returns to the editor when the toolbar widens under the menu', async () => {
    const toolbarLayout = layOutToolbarAt(300);
    const { onReturnToEditor } = renderToolbar(PLAIN);
    screen.getByRole('button', { name: 'More formatting' }).focus();
    await userEvent.keyboard('{ArrowDown}');

    toolbarLayout.resizeTo(4000);
    await tick();

    expect(screen.queryByRole('menu')).toBeNull();
    expect(screen.queryByRole('button', { name: 'More formatting' })).toBeNull();
    expect(onReturnToEditor).toHaveBeenCalled();
  });

  it('closes a menu and returns to the editor when its button moves into More formatting', async () => {
    const toolbarLayout = layOutToolbarAt(4000);
    const { onReturnToEditor } = renderToolbar(PLAIN);
    const editor = focusStandInEditorOnReturn(onReturnToEditor);
    screen.getByRole('button', { name: 'Formula kind' }).focus();
    await userEvent.keyboard('{ArrowDown}');

    toolbarLayout.resizeTo(300);
    await tick();

    expect(screen.queryByRole('menu')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Formula kind' })).toBeNull();
    expect(document.activeElement).toBe(editor);
    expect(onReturnToEditor).toHaveBeenCalledOnce();
  });

  it('keeps a menu open when the toolbar narrows and its button still fits', async () => {
    const toolbarLayout = layOutToolbarAt(4000);
    const { onReturnToEditor } = renderToolbar(PLAIN);
    screen.getByRole('button', { name: /^Text style/ }).focus();
    await userEvent.keyboard('{ArrowDown}');

    toolbarLayout.resizeTo(300);
    await tick();

    expect(screen.getByRole('menu')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'More formatting' })).toBeTruthy();
    expect(onReturnToEditor).not.toHaveBeenCalled();
  });

  it('moves the Tab stop to More formatting when the last focused button moves into it', async () => {
    const toolbarLayout = layOutToolbarAt(4000);
    const { toolbar } = renderToolbar(PLAIN);
    screen.getByRole('button', { name: 'Formula kind' }).focus();

    toolbarLayout.resizeTo(300);
    await tick();

    const tabStops = within(toolbar)
      .getAllByRole('button')
      .filter((button) => button.tabIndex === 0);
    expect(tabStops).toEqual([screen.getByRole('button', { name: 'More formatting' })]);
  });

  it('gives the Tab stop back to the button when the toolbar widens again', async () => {
    const toolbarLayout = layOutToolbarAt(4000);
    const { toolbar } = renderToolbar(PLAIN);
    screen.getByRole('button', { name: 'Formula kind' }).focus();
    toolbarLayout.resizeTo(300);
    await tick();

    toolbarLayout.resizeTo(4000);
    await tick();

    const tabStops = within(toolbar)
      .getAllByRole('button')
      .filter((button) => button.tabIndex === 0);
    expect(tabStops).toEqual([screen.getByRole('button', { name: 'Formula kind' })]);
  });

  it('moves the focus to More formatting when the focused button moves into it', async () => {
    const toolbarLayout = layOutToolbarAt(4000);
    renderToolbar(PLAIN);
    screen.getByRole('button', { name: 'Formula kind' }).focus();

    toolbarLayout.resizeTo(300);
    await tick();

    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'More formatting' }));
  });

  it('gives the focus back to the button when the toolbar widens under More formatting', async () => {
    const toolbarLayout = layOutToolbarAt(4000);
    renderToolbar(PLAIN);
    screen.getByRole('button', { name: 'Formula kind' }).focus();
    toolbarLayout.resizeTo(300);
    await tick();

    toolbarLayout.resizeTo(4000);
    await tick();

    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Formula kind' }));
  });

  it('gives the focus back to the button when the toolbar widens enough for it while More formatting stays', async () => {
    const toolbarLayout = layOutToolbarAt(4000);
    const { toolbar } = renderToolbar(PLAIN);
    screen.getByRole('button', { name: 'Task list' }).focus();
    toolbarLayout.resizeTo(300);
    await tick();

    toolbarLayout.resizeTo(400);
    await tick();

    const taskList = screen.getByRole('button', { name: 'Task list' });
    const tabStops = within(toolbar)
      .getAllByRole('button')
      .filter((button) => button.tabIndex === 0);
    expect(screen.getByRole('button', { name: 'More formatting' })).toBeTruthy();
    expect(document.activeElement).toBe(taskList);
    expect(tabStops).toEqual([taskList]);
  });

  it('keeps the focus and the Tab stop on More formatting when the toolbar widens and it stays', async () => {
    const toolbarLayout = layOutToolbarAt(300);
    const { toolbar } = renderToolbar(PLAIN);
    const moreButton = screen.getByRole('button', { name: 'More formatting' });
    moreButton.focus();

    toolbarLayout.resizeTo(400);
    await tick();

    const tabStops = within(toolbar)
      .getAllByRole('button')
      .filter((button) => button.tabIndex === 0);
    expect(screen.getByRole('button', { name: 'Task list' })).toBeTruthy();
    expect(document.activeElement).toBe(moreButton);
    expect(tabStops).toEqual([moreButton]);
  });

  it('keeps the Tab stop on More formatting after the focus leaves it and the toolbar widens', async () => {
    const toolbarLayout = layOutToolbarAt(300);
    const { toolbar } = renderToolbar(PLAIN);
    const moreButton = screen.getByRole('button', { name: 'More formatting' });
    moreButton.focus();
    moreButton.blur();

    toolbarLayout.resizeTo(400);
    await tick();

    const tabStops = within(toolbar)
      .getAllByRole('button')
      .filter((button) => button.tabIndex === 0);
    expect(tabStops).toEqual([moreButton]);
  });

  it('moves the focus to the last control when the toolbar widens under a focused More formatting', async () => {
    const toolbarLayout = layOutToolbarAt(300);
    renderToolbar(PLAIN);
    screen.getByRole('button', { name: 'More formatting' }).focus();

    toolbarLayout.resizeTo(4000);
    await tick();

    expect(screen.queryByRole('button', { name: 'More formatting' })).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Rich text' }));
  });

  it('leaves the focus where it went when another control takes it during the layout change', async () => {
    const toolbarLayout = layOutToolbarAt(4000);
    renderToolbar(PLAIN);
    const controlOutsideToolbar = document.body.appendChild(document.createElement('button'));
    onTestFinished(() => controlOutsideToolbar.remove());
    screen.getByRole('button', { name: 'Formula kind' }).focus();

    toolbarLayout.resizeTo(300);
    controlOutsideToolbar.focus();
    await tick();

    expect(document.activeElement).toBe(controlOutsideToolbar);
  });
});
