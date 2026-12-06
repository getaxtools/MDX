import { createTranslator } from '@mdx/i18n';
import { render, screen } from '@testing-library/svelte';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { ViewerCommand } from '../viewer/viewerCommands';
import type { ProtectedNotesView } from './ProtectedNotesActions';
import ProtectedNotesSection from './ProtectedNotesSection.svelte';

const NOT_SET_UP: ProtectedNotesView = {
  state: 'notSetUp',
  canUnlockOnThisPc: false,
  notes: [],
  isBusy: false,
};
const UNLOCKED_EMPTY: ProtectedNotesView = { ...NOT_SET_UP, state: 'unlocked' };
const BANK_DETAILS = {
  noteId: 'a'.repeat(32),
  title: 'Bank details',
  canonicalKey: `protected:c:\\notes|${'a'.repeat(32)}`,
};
const PASSPORT = {
  noteId: 'b'.repeat(32),
  title: 'Passport',
  canonicalKey: `protected:c:\\notes|${'b'.repeat(32)}`,
};

function renderSection(view: ProtectedNotesView) {
  const onCommand = vi.fn<(command: ViewerCommand) => void>();
  const { rerender } = render(ProtectedNotesSection, {
    view,
    translator: createTranslator(),
    isExpanded: true,
    onToggleExpanded: vi.fn(),
    activeDocumentKey: BANK_DETAILS.canonicalKey,
    onCommand,
  });
  return { onCommand, rerender };
}

describe('ProtectedNotesSection', () => {
  it('offers to protect notes when the workspace has no section', async () => {
    const { onCommand } = renderSection(NOT_SET_UP);

    await userEvent.click(screen.getByRole('button', { name: 'Protect Notes…' }));

    expect(onCommand).toHaveBeenCalledWith({ kind: 'showProtectedSetUp' });
  });

  it('names an unlocked section as unlocked in its heading', () => {
    renderSection(UNLOCKED_EMPTY);

    expect(screen.getByRole('heading', { name: 'Protected notes Unlocked' })).toBeTruthy();
    expect(screen.getByText('No protected notes yet.')).toBeTruthy();
  });

  it('names a locked section as locked, and lists nothing', () => {
    renderSection({ ...NOT_SET_UP, state: 'locked' });

    expect(screen.getByRole('heading', { name: 'Protected notes Locked' })).toBeTruthy();
    expect(screen.queryByRole('list')).toBeNull();
    expect(screen.getByLabelText('Password')).toBeTruthy();
  });

  it('opens a protected note from the list and marks the one shown', async () => {
    const { onCommand } = renderSection({ ...UNLOCKED_EMPTY, notes: [BANK_DETAILS, PASSPORT] });

    await userEvent.click(screen.getByRole('button', { name: 'Passport' }));

    expect(onCommand).toHaveBeenCalledWith({ kind: 'openProtectedNote', noteId: PASSPORT.noteId });
    expect(screen.getByRole('button', { name: 'Bank details' }).getAttribute('aria-current')).toBe('page');
  });

  it('offers to move a protected note out from its row menu', async () => {
    const { onCommand } = renderSection({ ...UNLOCKED_EMPTY, notes: [BANK_DETAILS, PASSPORT] });

    await userEvent.pointer({
      keys: '[MouseRight]',
      target: screen.getByRole('button', { name: 'Passport' }),
    });
    await userEvent.click(screen.getByRole('menuitem', { name: 'Move Out of Protected Notes…' }));

    expect(onCommand).toHaveBeenCalledWith({ kind: 'showProtectedMoveOut', noteId: PASSPORT.noteId });
    expect(onCommand).not.toHaveBeenCalledWith({ kind: 'openProtectedNote', noteId: PASSPORT.noteId });
  });

  it('opens the row menu from the keyboard and gives the focus back when it closes', async () => {
    renderSection({ ...UNLOCKED_EMPTY, notes: [BANK_DETAILS] });
    const row = screen.getByRole('button', { name: 'Bank details' });
    row.focus();

    await userEvent.keyboard('{Shift>}{F10}{/Shift}');
    expect(screen.getByRole('menu', { name: 'Actions for Bank details' })).toBeTruthy();
    await userEvent.keyboard('{Escape}');

    expect(screen.queryByRole('menu')).toBeNull();
    expect(document.activeElement).toBe(row);
  });

  it('closes the row menu when its note is no longer listed, as on a lock', async () => {
    const { rerender } = renderSection({ ...UNLOCKED_EMPTY, notes: [BANK_DETAILS] });
    screen.getByRole('button', { name: 'Bank details' }).focus();
    await userEvent.keyboard('{Shift>}{F10}{/Shift}');

    await rerender({ view: UNLOCKED_EMPTY });
    const whileUnlisted = screen.queryByRole('menu');
    await rerender({ view: { ...UNLOCKED_EMPTY, notes: [BANK_DETAILS] } });

    expect(whileUnlisted).toBeNull();
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('creates a protected note with the typed title', async () => {
    const { onCommand } = renderSection(UNLOCKED_EMPTY);

    await userEvent.click(screen.getByRole('button', { name: 'New Protected Note' }));
    await userEvent.type(screen.getByLabelText('Title of the new protected note'), 'Passport{Enter}');

    expect(onCommand).toHaveBeenCalledWith({ kind: 'createProtectedNote', title: 'Passport' });
  });

  it.each([
    ['olderNotes', 'This protected section is older than when this PC last opened it.'],
    ['changedVault', 'An old password may open it again.'],
    ['checkUnavailable', 'MDX could not check whether this protected section is older'],
  ] as const)('shows the %s folder warning in place of the notes', (folderWarning, wording) => {
    renderSection({ ...UNLOCKED_EMPTY, folderWarning });

    expect(screen.getByRole('alert').textContent).toContain(wording);
    expect(screen.queryByRole('list')).toBeNull();
    expect(screen.queryByRole('button', { name: 'New Protected Note' })).toBeNull();
  });

  it('keeps the folder only from the warning’s own button', async () => {
    const { onCommand } = renderSection({ ...UNLOCKED_EMPTY, folderWarning: 'olderNotes' });

    await userEvent.click(screen.getByRole('button', { name: 'Protected notes Unlocked' }));
    await userEvent.keyboard('{Enter}');
    expect(onCommand).not.toHaveBeenCalledWith({ kind: 'acceptProtectedFolder' });
    await userEvent.click(screen.getByRole('button', { name: 'Keep This Folder' }));

    expect(onCommand).toHaveBeenCalledWith({ kind: 'acceptProtectedFolder' });
  });

  it('locks from the section header, whose tooltip names the shortcut', async () => {
    const { onCommand } = renderSection(UNLOCKED_EMPTY);
    const lock = screen.getByRole('button', { name: 'Lock Protected Notes' });

    await userEvent.click(lock);

    expect(lock.getAttribute('title')).toBe('Lock Protected Notes (Ctrl+Alt+L)');
    expect(onCommand).toHaveBeenCalledWith({ kind: 'lockProtectedNotes' });
  });

  it('offers to lock instead of keeping a folder the user does not trust', async () => {
    const { onCommand } = renderSection({ ...UNLOCKED_EMPTY, folderWarning: 'changedVault' });

    await userEvent.click(screen.getByRole('button', { name: 'Lock' }));

    expect(onCommand).toHaveBeenCalledWith({ kind: 'lockProtectedNotes' });
    expect(onCommand).not.toHaveBeenCalledWith({ kind: 'acceptProtectedFolder' });
  });

  it('offers no Lock button while the section is locked', () => {
    renderSection({ ...UNLOCKED_EMPTY, state: 'locked' });

    expect(screen.queryByRole('button', { name: 'Lock Protected Notes' })).toBeNull();
  });

  it('offers Forget This PC only while this PC remembers the section', async () => {
    const { onCommand } = renderSection({ ...UNLOCKED_EMPTY, canUnlockOnThisPc: true });

    await userEvent.click(screen.getByRole('button', { name: 'Forget This PC' }));

    expect(onCommand).toHaveBeenCalledWith({ kind: 'forgetProtectedOnThisPc' });
  });

  it('does not offer Forget This PC to a section this PC does not remember', () => {
    renderSection(UNLOCKED_EMPTY);

    expect(screen.queryByRole('button', { name: 'Forget This PC' })).toBeNull();
  });

  it('searches the unlocked section as the user types', async () => {
    const { onCommand } = renderSection({ ...UNLOCKED_EMPTY, notes: [BANK_DETAILS, PASSPORT] });

    await userEvent.type(screen.getByRole('searchbox', { name: 'Search protected notes' }), 'iban');

    expect(onCommand).toHaveBeenLastCalledWith({ kind: 'searchProtectedNotes', query: 'iban' });
  });

  it('lists only the notes the search found', () => {
    renderSection({
      ...UNLOCKED_EMPTY,
      notes: [BANK_DETAILS, PASSPORT],
      search: { query: 'iban', foundNotes: [BANK_DETAILS] },
    });

    expect(screen.getByRole('button', { name: 'Bank details' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Passport' })).toBeNull();
  });

  it('says the search is under way, then that nothing matches', async () => {
    const notes = [BANK_DETAILS, PASSPORT];
    const { rerender } = render(ProtectedNotesSection, {
      view: { ...UNLOCKED_EMPTY, notes, search: { query: 'visa' } },
      translator: createTranslator(),
      isExpanded: true,
      onToggleExpanded: vi.fn(),
      onCommand: vi.fn(),
    });
    expect(screen.getByRole('status').textContent).toBe('Searching…');

    await rerender({ view: { ...UNLOCKED_EMPTY, notes, search: { query: 'visa', foundNotes: [] } } });

    expect(screen.getByRole('status').textContent).toBe('No protected note matches.');
    expect(screen.queryByRole('list')).toBeNull();
  });

  it('offers no search while the section has no notes', () => {
    renderSection(UNLOCKED_EMPTY);

    expect(screen.queryByRole('searchbox')).toBeNull();
  });

  it('shows the search still in place when the section is shown again', () => {
    renderSection({
      ...UNLOCKED_EMPTY,
      notes: [BANK_DETAILS, PASSPORT],
      search: { query: 'iban', foundNotes: [BANK_DETAILS] },
    });

    expect(screen.getByRole<HTMLInputElement>('searchbox').value).toBe('iban');
  });

  it('empties the search box when another section is shown', async () => {
    const notes = [BANK_DETAILS, PASSPORT];
    const { rerender } = render(ProtectedNotesSection, {
      view: { ...UNLOCKED_EMPTY, notes, search: { query: 'iban', foundNotes: [BANK_DETAILS] } },
      translator: createTranslator(),
      isExpanded: true,
      onToggleExpanded: vi.fn(),
      onCommand: vi.fn(),
    });

    await rerender({ view: { ...UNLOCKED_EMPTY, notes: [PASSPORT] } });

    expect(screen.getByRole<HTMLInputElement>('searchbox').value).toBe('');
  });
});

describe('ProtectedNotesSection that could not read the list', () => {
  const LOCKED_UNKNOWN: ProtectedNotesView = { ...NOT_SET_UP, state: 'lockedUnknown' };

  it('does not call the section locked in its heading', () => {
    renderSection(LOCKED_UNKNOWN);

    expect(screen.getByRole('heading', { name: 'Protected notes Status unknown' })).toBeTruthy();
  });

  it('says why in a full sentence, announced when it appears, and lists nothing', () => {
    renderSection(LOCKED_UNKNOWN);

    expect(screen.getByRole('alert').textContent).toBe(
      'The protected notes could not be locked or read. Try again, or lock all protected notes.',
    );
    expect(screen.queryByRole('list')).toBeNull();
    expect(screen.queryByLabelText('Password')).toBeNull();
  });

  it('retries by its accessible name with the mouse', async () => {
    const { onCommand } = renderSection(LOCKED_UNKNOWN);

    await userEvent.click(screen.getByRole('button', { name: 'Try Again' }));

    expect(onCommand).toHaveBeenCalledWith({ kind: 'retryProtectedRead' });
  });

  it('locks every section by its accessible name with the mouse', async () => {
    const { onCommand } = renderSection(LOCKED_UNKNOWN);

    await userEvent.click(screen.getByRole('button', { name: 'Lock All Protected Notes' }));

    expect(onCommand).toHaveBeenCalledWith({ kind: 'lockAllProtectedNotes' });
  });

  it('reaches both actions with Tab and operates them with Enter and Space', async () => {
    const { onCommand } = renderSection(LOCKED_UNKNOWN);

    await userEvent.tab();
    await userEvent.tab();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Try Again' }));
    await userEvent.keyboard('{Enter}');
    await userEvent.tab();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Lock All Protected Notes' }));
    await userEvent.keyboard(' ');

    expect(onCommand.mock.calls.map(([command]) => command.kind)).toEqual([
      'retryProtectedRead',
      'lockAllProtectedNotes',
    ]);
  });

  it('cannot act while a read is under way', () => {
    renderSection({ ...LOCKED_UNKNOWN, isBusy: true });

    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Try Again' }).disabled).toBe(true);
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Lock All Protected Notes' }).disabled).toBe(
      true,
    );
  });
});
