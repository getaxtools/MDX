import type { FormulaEditRequest } from '@mdx/editor';
import { createTranslator } from '@mdx/i18n';
import type { FormulaPreview } from '@mdx/renderer';
import { render, screen, within } from '@testing-library/svelte';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import EquationDialog from './EquationDialog.svelte';

const NEW_INLINE: FormulaEditRequest = {
  target: { from: 8, to: 8, original: '' },
  source: '',
  kind: 'inline',
  isExisting: false,
  editedLines: { top: 100, bottom: 124, left: 40 },
};

function fakePreview(tex: string): Promise<FormulaPreview> {
  return Promise.resolve(
    tex.endsWith('{')
      ? { kind: 'error', message: "Expected '}', got 'EOF' at end of input", position: tex.length - 1 }
      : { kind: 'typeset', html: `<span class="typeset">${tex}</span>` },
  );
}

function renderDialog(request: FormulaEditRequest = NEW_INLINE) {
  const callbacks = {
    onInsert: vi.fn(),
    onCancel: vi.fn(),
    onKindChange: vi.fn(),
    onAutomaticFractionChange: vi.fn(),
  };
  render(EquationDialog, {
    request,
    lastKind: 'inline',
    isAutomaticFractionOn: false,
    translator: createTranslator(),
    previewFormula: fakePreview,
    ...callbacks,
  });
  const dialog = screen.getByRole('dialog', { name: 'Equation' });
  const source = screen.getByRole('textbox', { name: 'TeX source' });
  return { dialog, source, ...callbacks };
}

describe('EquationDialog', () => {
  // CodeMirror measures text positions, which jsdom does not lay out.
  beforeEach(() => {
    Object.defineProperty(Range.prototype, 'getClientRects', {
      configurable: true,
      value: () => [new DOMRect(0, 0, 1, 1)],
    });
    Object.defineProperty(Range.prototype, 'getBoundingClientRect', {
      configurable: true,
      value: () => new DOMRect(0, 0, 1, 1),
    });
  });

  afterEach(() => {
    Reflect.deleteProperty(Range.prototype, 'getClientRects');
    Reflect.deleteProperty(Range.prototype, 'getBoundingClientRect');
    vi.restoreAllMocks();
  });

  it('opens named Equation with the focus in the TeX source', () => {
    const { source } = renderDialog({ ...NEW_INLINE, source: 'x^2' });

    expect(document.activeElement).toBe(source);
    expect(source.textContent).toBe('x^2');
  });

  it('shows the typeset formula', async () => {
    renderDialog({ ...NEW_INLINE, source: 'x^2' });

    const preview = screen.getByRole('group', { name: 'Preview' });

    await vi.waitFor(() => expect(preview.querySelector('.typeset')?.textContent).toBe('x^2'));
  });

  it('error names its position and is announced once', async () => {
    renderDialog({ ...NEW_INLINE, source: '\\frac{1}{' });
    const status = screen.getByRole('status');
    const announcements: string[] = [];
    new MutationObserver(() => announcements.push(status.textContent)).observe(status, {
      childList: true,
      characterData: true,
      subtree: true,
    });
    await vi.waitFor(() => expect(status.textContent).not.toBe(''));

    await userEvent.click(screen.getByRole('button', { name: 'Display' }));
    await new Promise((resolve) => setTimeout(resolve, 100));

    expect(screen.getByText(/^Error at character 9:/)).toBeTruthy();
    expect(status.textContent).toBe("Error: Expected '}', got 'EOF' at end of input");
    expect(announcements.filter((text) => text !== '')).toHaveLength(1);
  });

  it('a source the editor refuses keeps the dialog open and says why', async () => {
    const { onInsert, onCancel } = renderDialog({ ...NEW_INLINE, source: 'a$ b' });
    onInsert.mockReturnValue('dollarEndsInlineFormula');

    await userEvent.keyboard('{Enter}');

    expect(screen.getByRole('dialog', { name: 'Equation' })).toBeTruthy();
    expect(screen.getByRole('status').textContent).toMatch(/^A dollar sign or line break here would end/);
    expect(onCancel).not.toHaveBeenCalled();
  });

  it('the name stays Equation, with a purpose line and a Close button beside the title', () => {
    const { dialog } = renderDialog();
    const title = within(dialog).getByRole('heading', { level: 2 });
    const header = title.closest('header');
    if (!header) throw new Error('The title must sit in a header');

    expect(title.textContent).toBe('Equation');
    expect(document.getElementById(dialog.getAttribute('aria-describedby') ?? '')?.textContent).toBe(
      'Write a formula in TeX or build it visually, then insert it at the cursor.',
    );
    expect(within(header).getByRole('button', { name: 'Close' }).title).toBe('Close (Esc)');
  });

  it('the footer shows the Ctrl+Enter hint before a quiet Cancel and the Insert button', () => {
    const { dialog } = renderDialog({ ...NEW_INLINE, source: 'x' });
    const footer = within(dialog).getByText('Ctrl+Enter to insert').parentElement;
    if (!footer) throw new Error('The hint must sit in the footer');

    expect(
      within(footer)
        .getAllByRole('button')
        .map((button) => button.textContent.trim()),
    ).toEqual(['Cancel', 'Insert']);
  });

  it('Close beside the title cancels like Escape', async () => {
    const { onCancel, onInsert } = renderDialog({ ...NEW_INLINE, source: 'x' });

    await userEvent.click(screen.getByRole('button', { name: 'Close' }));

    expect(onCancel).toHaveBeenCalledOnce();
    expect(onInsert).not.toHaveBeenCalled();
  });

  it('Escape leaves the document and returns focus', async () => {
    const { onCancel, onInsert } = renderDialog({ ...NEW_INLINE, source: 'x' });

    await userEvent.keyboard('{Escape}');

    expect(onCancel).toHaveBeenCalledOnce();
    expect(onInsert).not.toHaveBeenCalled();
  });

  it('Enter inserts an inline formula and Ctrl+Enter a display one', async () => {
    const { onInsert } = renderDialog({ ...NEW_INLINE, source: '\\pi r^2' });

    await userEvent.keyboard('{Enter}');
    await userEvent.click(screen.getByRole('button', { name: 'Display' }));
    screen.getByRole('textbox', { name: 'TeX source' }).focus();
    await userEvent.keyboard('{Control>}{Enter}{/Control}');

    expect(onInsert.mock.calls).toEqual([
      [{ tex: '\\pi r^2', kind: 'inline' }],
      [{ tex: '\\pi r^2', kind: 'display' }],
    ]);
  });

  it('a formula already in the text keeps its kind', () => {
    renderDialog({ ...NEW_INLINE, source: 'x', kind: 'display', isExisting: true });

    expect(screen.getByRole('button', { name: 'Display' }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Inline' }).disabled).toBe(true);
  });

  it('the dialog does not cover the edited line', () => {
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 400, 240));

    const { dialog } = renderDialog();

    expect(Number.parseFloat(dialog.style.top)).toBeGreaterThanOrEqual(124);
  });

  it('a dialog taller than the room beside the edited line is shortened instead of covering it', () => {
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(
      new DOMRect(0, 0, 400, globalThis.innerHeight),
    );

    const { dialog } = renderDialog();

    expect(Number.parseFloat(dialog.style.top)).toBeGreaterThanOrEqual(124);
    expect(
      Number.parseFloat(dialog.style.top) + Number.parseFloat(dialog.style.maxHeight),
    ).toBeLessThanOrEqual(globalThis.innerHeight);
  });

  it('Tab stays inside the dialog', async () => {
    renderDialog({ ...NEW_INLINE, source: 'x' });
    screen.getByRole('button', { name: 'Insert' }).focus();

    await userEvent.tab();

    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Close' }));
  });

  it('TeX / Visual and Inline / Display are segmented controls in one row above the fields', () => {
    const { source } = renderDialog();
    const sourceChoice = screen.getByRole('group', { name: 'Formula source' });
    const kindChoice = screen.getByRole('group', { name: 'Formula kind' });
    const pressedStates = (group: HTMLElement) =>
      [...group.querySelectorAll('button')].map((button) => [
        button.textContent.trim(),
        button.getAttribute('aria-pressed'),
      ]);

    expect(pressedStates(sourceChoice)).toEqual([
      ['TeX', 'true'],
      ['Visual', 'false'],
    ]);
    expect(pressedStates(kindChoice)).toEqual([
      ['Inline', 'true'],
      ['Display', 'false'],
    ]);
    expect(sourceChoice.parentElement).toBe(kindChoice.parentElement);
    expect(sourceChoice.compareDocumentPosition(source) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('choosing Display presses it and releases Inline', async () => {
    const { onKindChange } = renderDialog();

    await userEvent.click(screen.getByRole('button', { name: 'Display' }));

    expect(screen.getByRole('button', { name: 'Display' }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByRole('button', { name: 'Inline' }).getAttribute('aria-pressed')).toBe('false');
    expect(onKindChange).toHaveBeenCalledWith('display');
  });

  it('a suggestion has a name and a preview', async () => {
    renderDialog();

    await userEvent.keyboard(String.raw`\fra`);

    const suggestion = await screen.findByRole('option', { name: String.raw`\frac` });
    await vi.waitFor(() => expect(suggestion.querySelector('.typeset')).not.toBeNull());
  });

  it('automatic fractions are off until turned on, and the choice is reported', async () => {
    const { onAutomaticFractionChange } = renderDialog();
    const automaticFractions = screen.getByRole<HTMLInputElement>('checkbox', {
      name: 'Automatic fractions',
    });
    const wasOn = automaticFractions.checked;

    await userEvent.click(automaticFractions);

    expect(wasOn).toBe(false);
    expect(onAutomaticFractionChange).toHaveBeenCalledWith(true);
  });

  it('choosing the quadratic formula puts its source in the field and the focus back there', async () => {
    renderDialog();
    const quadratic = await screen.findByRole('gridcell', { name: 'Quadratic formula' });

    quadratic.focus();
    await userEvent.keyboard('{Enter}');

    const source = screen.getByRole('textbox', { name: 'TeX source' });
    expect(source.textContent).toBe(String.raw`x = \frac{-b \pm \sqrt{b^2 - 4ac}}{2a}`);
    expect(source.contains(document.activeElement) || document.activeElement === source).toBe(true);
  });

  it('template tiles keep the keyboard model', async () => {
    const { source } = renderDialog();
    const tiles = within(screen.getByRole('grid', { name: 'Formula templates' })).getAllByRole('gridcell');
    source.focus();

    await userEvent.tab();
    await userEvent.tab();
    const reachedByTab = document.activeElement;
    await userEvent.keyboard('{ArrowRight}');

    expect(reachedByTab).toBe(tiles[0]);
    expect(document.activeElement).toBe(tiles[1]);
  });

  it('the template tiles are one Tab stop', async () => {
    renderDialog({ ...NEW_INLINE, source: 'x' });
    const tiles = within(screen.getByRole('grid', { name: 'Formula templates' })).getAllByRole('gridcell');
    tiles[0]?.focus();

    await userEvent.tab();

    expect(tiles.filter((tile) => tile.tabIndex === 0)).toHaveLength(1);
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Cancel' }));
  });
});
