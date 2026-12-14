import { DEFAULT_VIEW_SETTINGS, type ViewSettings } from '@mdx/core';
import { createTranslator } from '@mdx/i18n';
import { InMemoryRemoteDocuments } from '@mdx/platform';
import { render, screen, within } from '@testing-library/svelte';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import SettingsDialog from './SettingsDialog.svelte';

const DATA_FOLDER = 'C:\\Users\\Ada\\AppData\\Roaming\\MDX';

function renderSettings(settings: ViewSettings = DEFAULT_VIEW_SETTINGS) {
  const onCommand = vi.fn();
  const onClose = vi.fn();
  render(SettingsDialog, {
    settings,
    dataFolder: DATA_FOLDER,
    translator: createTranslator(),
    onCommand,
    onClose,
  });
  return { onCommand, onClose };
}

describe('SettingsDialog', () => {
  describe('Notes', () => {
    it('path and actions have accessible names', async () => {
      const onCommand = vi.fn();
      render(SettingsDialog, {
        settings: DEFAULT_VIEW_SETTINGS,
        dataFolder: DATA_FOLDER,
        notesFolder: 'C:\\Users\\Ana\\Documents\\MDX Notes',
        translator: createTranslator(),
        onCommand,
        onClose: vi.fn(),
      });

      const section = screen.getByRole('region', { name: 'Notes' });
      const open = within(section).getByRole('button', { name: 'Open in File Explorer' });
      await userEvent.click(open);

      expect(open.getAttribute('aria-describedby')).toContain('settings-notes-folder');
      expect(section.textContent).toContain('C:\\Users\\Ana\\Documents\\MDX Notes');
      expect(onCommand).toHaveBeenCalledWith({
        kind: 'revealInFileManager',
        path: 'C:\\Users\\Ana\\Documents\\MDX Notes',
      });
    });

    it('Change Location is reached by keyboard after Open in File Explorer', async () => {
      const onCommand = vi.fn();
      render(SettingsDialog, {
        settings: DEFAULT_VIEW_SETTINGS,
        dataFolder: DATA_FOLDER,
        notesFolder: 'C:\\Users\\Ana\\Documents\\MDX Notes',
        translator: createTranslator(),
        onCommand,
        onClose: vi.fn(),
      });
      const section = screen.getByRole('region', { name: 'Notes' });
      within(section).getByRole('button', { name: 'Open in File Explorer' }).focus();

      await userEvent.tab();
      await userEvent.keyboard('{Enter}');

      expect(document.activeElement?.textContent.trim()).toBe('Change Location…');
      expect(onCommand).toHaveBeenCalledWith({ kind: 'changeNotesLocation' });
    });

    it('has no Notes section outside a Notes workspace', () => {
      renderSettings();

      expect(screen.queryByRole('region', { name: 'Notes' })).toBeNull();
    });
  });

  describe('per-workspace scope', () => {
    function renderWithWorkspace(overrides: Record<string, string>) {
      const onCommand = vi.fn();
      render(SettingsDialog, {
        settings: DEFAULT_VIEW_SETTINGS,
        dataFolder: DATA_FOLDER,
        workspace: { name: 'Reading', overrides },
        translator: createTranslator(),
        onCommand,
        onClose: vi.fn(),
      });
      return { onCommand };
    }

    it('offers a scope for theme, reading width and typography only', () => {
      renderWithWorkspace({});

      const scopes = screen.getAllByRole('combobox', { name: 'Applies to' });

      expect(scopes).toHaveLength(3);
      expect(screen.getAllByRole('option', { name: 'Only Reading' })).toHaveLength(3);
    });

    it('shows which settings the workspace overrides', () => {
      renderWithWorkspace({ theme: 'dark' });

      const [themeScope, ...others] = screen.getAllByRole('combobox', { name: 'Applies to' });

      expect((themeScope as HTMLSelectElement).value).toBe('workspace');
      expect(others.map((scope) => (scope as HTMLSelectElement).value)).toEqual(['app', 'app']);
    });

    it('choosing This workspace starts an override, and All workspaces clears it', async () => {
      const { onCommand } = renderWithWorkspace({ theme: 'dark' });
      const [themeScope] = screen.getAllByRole('combobox', { name: 'Applies to' });

      await userEvent.selectOptions(themeScope as HTMLSelectElement, 'app');

      expect(onCommand).toHaveBeenCalledWith({
        kind: 'setWorkspaceOverride',
        field: 'theme',
        isOverridden: false,
      });
    });

    it('offers no scope without workspaces', () => {
      renderSettings();

      expect(screen.queryByRole('combobox', { name: 'Applies to' })).toBeNull();
    });
  });

  it('opens with the search box focused', () => {
    renderSettings();

    expect(screen.getByRole('dialog', { name: 'Settings' })).toBeTruthy();
    expect(document.activeElement).toBe(screen.getByRole('searchbox', { name: 'Search settings' }));
  });

  it('shows the current settings in labelled controls with descriptions', () => {
    renderSettings({ ...DEFAULT_VIEW_SETTINGS, theme: 'dark' });

    const theme = screen.getByRole<HTMLSelectElement>('combobox', { name: 'Theme' });
    const outline = screen.getByRole<HTMLInputElement>('checkbox', { name: 'Show Outline' });

    expect(theme.value).toBe('dark');
    expect(theme.getAttribute('aria-describedby')).toBe('setting-theme-description');
    expect(outline.checked).toBe(false);
    expect(screen.getByRole('region', { name: 'Appearance' })).toBeTruthy();
  });

  it('applies a chosen value at once', async () => {
    const { onCommand } = renderSettings();

    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Typography' }), 'Academic');
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Zoom' }), '125%');

    expect(onCommand).toHaveBeenCalledWith({ kind: 'setTypography', typography: 'academic' });
    expect(onCommand).toHaveBeenCalledWith({ kind: 'setZoom', zoomPercent: 125 });
  });

  it('offers the display language, starting with the language of Windows', async () => {
    const { onCommand } = renderSettings();
    const language = screen.getByRole<HTMLSelectElement>('combobox', { name: 'Display Language' });

    await userEvent.selectOptions(language, 'English');

    expect(language.options[0]?.textContent).toBe('Same as Windows');
    expect(onCommand).toHaveBeenCalledWith({ kind: 'setLanguage', language: 'en' });
  });

  it('toggles a panel with its checkbox', async () => {
    const { onCommand } = renderSettings();

    await userEvent.click(screen.getByRole('checkbox', { name: 'Show Status Bar' }));

    expect(onCommand).toHaveBeenCalledWith({ kind: 'toggleStatusBar' });
  });

  it('shows only the settings that match the search', async () => {
    renderSettings();

    await userEvent.type(screen.getByRole('searchbox', { name: 'Search settings' }), 'width');

    expect(screen.getByRole('combobox', { name: 'Reading Width' })).toBeTruthy();
    expect(screen.queryByRole('combobox', { name: 'Theme' })).toBeNull();
    expect(screen.queryByRole('region', { name: 'Layout' })).toBeNull();
  });

  it('says when no setting matches', async () => {
    renderSettings();

    await userEvent.type(screen.getByRole('searchbox', { name: 'Search settings' }), 'banana');

    expect(screen.getByRole('status').textContent).toBe('No settings match “banana”.');
  });

  it('says where the data is kept and offers to clear it', async () => {
    const { onCommand } = renderSettings();
    const privacy = screen.getByRole('region', { name: 'Privacy' });

    await userEvent.click(screen.getByRole('button', { name: 'Clear All Data…' }));

    expect(privacy.textContent).toContain(DATA_FOLDER);
    expect(onCommand).toHaveBeenCalledWith({ kind: 'confirmClearAllData' });
  });

  it('says where the copies of web documents are kept', () => {
    renderSettings();

    const privacy = screen.getByRole('region', { name: 'Privacy' });

    expect(privacy.textContent).toContain(
      'Copies of the web documents you open are kept in %LOCALAPPDATA%\\getaxtools\\MDX\\Cache\\remote.',
    );
  });

  it('asks about each web document\u2019s pictures unless Always load is chosen', async () => {
    const { onCommand } = renderSettings();
    const privacy = within(screen.getByRole('region', { name: 'Privacy' }));
    const choice = privacy.getByRole('combobox', { name: 'Remote images' });

    expect((choice as HTMLSelectElement).value).toBe('ask');
    await userEvent.selectOptions(choice, 'always');

    expect(onCommand).toHaveBeenCalledWith({ kind: 'setRemoteImages', remoteImages: 'always' });
  });

  it('finds Remote images by searching', async () => {
    renderSettings();

    await userEvent.type(screen.getByRole('searchbox', { name: 'Search settings' }), 'Remote images');

    expect(screen.getByRole('region', { name: 'Privacy' })).toBeTruthy();
  });

  it('finds Clear All Data by searching', async () => {
    renderSettings();

    await userEvent.type(screen.getByRole('searchbox', { name: 'Search settings' }), 'clear');

    expect(screen.getByRole('button', { name: 'Clear All Data…' })).toBeTruthy();
    expect(screen.queryByRole('region', { name: 'Appearance' })).toBeNull();
  });

  describe('offline copies of web documents', () => {
    const HALF_A_MEGABYTE = 512 * 1024;

    async function renderWithCopies(settings: ViewSettings = DEFAULT_VIEW_SETTINGS) {
      const cache = new InMemoryRemoteDocuments();
      for (const name of ['a', 'b']) {
        const address = `https://example.org/${name}.md`;
        cache.answers.set(address, {
          outcome: 'fetched',
          finalAddress: address,
          text: 'a'.repeat(HALF_A_MEGABYTE),
          encoding: 'utf-8',
          hasByteOrderMark: false,
          hasDecodingErrors: false,
          lineEnding: 'lf',
          fetchedAtMs: 0,
        });
        await cache.fetch({ requestId: name, address, openTabKeys: [] });
      }
      const onCommand = vi.fn();
      render(SettingsDialog, {
        settings,
        dataFolder: DATA_FOLDER,
        webDocumentCache: cache,
        translator: createTranslator(),
        onCommand,
        onClose: vi.fn(),
      });
      return { cache, onCommand, privacy: within(screen.getByRole('region', { name: 'Privacy' })) };
    }

    it('shows how much room the offline copies take', async () => {
      const { privacy } = await renderWithCopies();

      expect(await privacy.findByText('Offline copies of web documents: 1 MB in 2 copies.')).toBeTruthy();
    });

    it('clear only offline copies: the button removes the copies and keeps every setting', async () => {
      const { cache, onCommand, privacy } = await renderWithCopies();
      await privacy.findByText(/in 2 copies/);

      await userEvent.click(privacy.getByRole('button', { name: 'Clear Cached Web Documents' }));

      expect(cache.copies.size).toBe(0);
      expect(await privacy.findByText('Offline copies of web documents: 0 MB in 0 copies.')).toBeTruthy();
      expect(privacy.getByRole('status').textContent).toContain('Removed 2 offline copies.');
      expect(onCommand).not.toHaveBeenCalled();
    });

    it('says so when the offline copies could not be cleared', async () => {
      const { cache, privacy } = await renderWithCopies();
      cache.clearCache = () => Promise.reject(new Error('locked'));

      await userEvent.click(privacy.getByRole('button', { name: 'Clear Cached Web Documents' }));

      expect(await privacy.findByText('The offline copies could not be cleared. Try again.')).toBeTruthy();
    });

    it('shows the cache limit and sets a new one in whole megabytes', async () => {
      const { onCommand, privacy } = await renderWithCopies({
        ...DEFAULT_VIEW_SETTINGS,
        webDocumentCacheLimitMegabytes: 250,
      });
      const limit = privacy.getByRole('spinbutton', { name: 'Offline copies limit (MB)' });

      expect((limit as HTMLInputElement).value).toBe('250');
      await userEvent.clear(limit);
      await userEvent.type(limit, '20');
      await userEvent.tab();

      expect(onCommand).toHaveBeenCalledWith({ kind: 'setWebDocumentCacheLimit', megabytes: 20 });
    });

    it('cache over its limit: shows the new size once the app has applied a lower limit', async () => {
      const cache = new InMemoryRemoteDocuments();
      cache.answers.set('https://example.org/a.md', {
        outcome: 'fetched',
        finalAddress: 'https://example.org/a.md',
        text: 'a'.repeat(HALF_A_MEGABYTE),
        encoding: 'utf-8',
        hasByteOrderMark: false,
        hasDecodingErrors: false,
        lineEnding: 'lf',
        fetchedAtMs: 0,
      });
      await cache.fetch({ requestId: 'a', address: 'https://example.org/a.md', openTabKeys: [] });
      const limitListeners = new Set<() => void>();
      render(SettingsDialog, {
        settings: DEFAULT_VIEW_SETTINGS,
        dataFolder: DATA_FOLDER,
        webDocumentCache: {
          cacheSize: () => cache.cacheSize(),
          clearCache: () => cache.clearCache(),
          onLimitApplied: (listener: () => void) => {
            limitListeners.add(listener);
            return () => limitListeners.delete(listener);
          },
        },
        translator: createTranslator(),
        onCommand: vi.fn(),
        onClose: vi.fn(),
      });
      const privacy = within(screen.getByRole('region', { name: 'Privacy' }));
      await privacy.findByText('Offline copies of web documents: 0.5 MB in 1 copy.');

      cache.copies.clear();
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(privacy.getByText('Offline copies of web documents: 0.5 MB in 1 copy.')).toBeTruthy();
      for (const listener of limitListeners) listener();

      expect(await privacy.findByText('Offline copies of web documents: 0 MB in 0 copies.')).toBeTruthy();
    });

    it('keeps the cache limit when given one outside 0 to 1000 megabytes', async () => {
      const { onCommand, privacy } = await renderWithCopies();
      const limit = privacy.getByRole('spinbutton', { name: 'Offline copies limit (MB)' });

      await userEvent.clear(limit);
      await userEvent.type(limit, '1001');
      await userEvent.tab();

      expect(onCommand).not.toHaveBeenCalled();
      expect((limit as HTMLInputElement).value).toBe('100');
    });

    it('finds Clear Cached Web Documents by searching', async () => {
      await renderWithCopies();

      await userEvent.type(screen.getByRole('searchbox', { name: 'Search settings' }), 'cached');

      expect(screen.getByRole('button', { name: 'Clear Cached Web Documents' })).toBeTruthy();
    });

    it('offers no offline copies where the app opens no web documents', () => {
      renderSettings();

      expect(screen.queryByRole('button', { name: 'Clear Cached Web Documents' })).toBeNull();
    });
  });

  it('the Workspace kinds section lists the four settings and the kind choices', async () => {
    const { onCommand } = renderSettings();
    const section = within(screen.getByRole('region', { name: 'Workspace kinds' }));

    await userEvent.click(section.getByRole('button', { name: 'Choose Workspace Kinds…' }));

    expect(section.getByRole('combobox', { name: 'Switch kinds with' })).toBeTruthy();
    expect(section.getByRole('combobox', { name: 'Control wheel corner' })).toBeTruthy();
    expect(section.getByRole('checkbox', { name: 'Open the control wheel at the pointer' })).toBeTruthy();
    expect(section.getByRole('checkbox', { name: 'Control wheel button in the status bar' })).toBeTruthy();
    expect(onCommand).toHaveBeenCalledWith({ kind: 'showWorkspaceKindSettings' });
  });

  it('shows the control wheel keys in the Keyboard section', () => {
    renderSettings();

    const keyboard = within(screen.getByRole('region', { name: 'Keyboard' }));

    expect(keyboard.getByRole('group', { name: 'Show Control Wheel' }).textContent).toContain(
      'Ctrl+Shift+Space',
    );
  });

  it('the zoom description follows the setting', () => {
    renderSettings({ ...DEFAULT_VIEW_SETTINGS, ctrlWheelAction: 'zoom' });
    const zoomDescription = () => globalThis.document.getElementById('setting-zoom-description')?.textContent;
    expect(zoomDescription()).toContain('Ctrl with the mouse wheel');

    const keyboard = within(screen.getByRole('region', { name: 'Keyboard' }));
    const wheel = keyboard.getByRole<HTMLSelectElement>('combobox', { name: 'Ctrl with the mouse wheel' });

    expect(wheel.value).toBe('zoom');
  });

  it('the zoom description leaves the wheel out while it moves between files', () => {
    renderSettings();

    expect(globalThis.document.getElementById('setting-zoom-description')?.textContent).not.toContain(
      'wheel',
    );
  });

  describe('Protected notes', () => {
    const section = () => within(screen.getByRole('region', { name: 'Protected notes' }));
    const minutesBox = () =>
      section().getByRole<HTMLInputElement>('spinbutton', { name: 'Minutes without input before locking' });
    const neverBox = () =>
      section().getByRole<HTMLInputElement>('checkbox', { name: 'Never lock when idle' });

    it('shows the idle lock time in a box that takes whole minutes from 1 to 120', () => {
      renderSettings({ ...DEFAULT_VIEW_SETTINGS, protectedIdleLockMinutes: 25 });

      expect(minutesBox().value).toBe('25');
      expect([minutesBox().min, minutesBox().max, minutesBox().step]).toEqual(['1', '120', '1']);
      expect(minutesBox().getAttribute('aria-describedby')).toBe('setting-protectedIdleLock-description');
      expect(neverBox().checked).toBe(false);
    });

    it('sends a typed time once the box is left', async () => {
      const { onCommand } = renderSettings();

      await userEvent.clear(minutesBox());
      await userEvent.type(minutesBox(), '25');
      await userEvent.tab();

      expect(onCommand).toHaveBeenCalledOnce();
      expect(onCommand).toHaveBeenCalledWith({ kind: 'setProtectedIdleLockMinutes', minutes: 25 });
    });

    it('puts back the time it has when a typed one is not 1 to 120 whole minutes', async () => {
      const { onCommand } = renderSettings();
      const shownAfter: string[] = [];

      for (const typed of ['0', '121', '2.5', '']) {
        await userEvent.clear(minutesBox());
        if (typed) await userEvent.type(minutesBox(), typed);
        await userEvent.tab();
        shownAfter.push(minutesBox().value);
      }

      expect(onCommand).not.toHaveBeenCalled();
      expect(shownAfter).toEqual(['10', '10', '10', '10']);
    });

    it('never turns idle locking off, reached by keyboard and turned on with Space', async () => {
      const { onCommand } = renderSettings();
      minutesBox().focus();

      await userEvent.tab();
      await userEvent.keyboard(' ');

      expect(globalThis.document.activeElement).toBe(neverBox());
      expect(onCommand).toHaveBeenCalledWith({ kind: 'setProtectedIdleLockMinutes', minutes: 'never' });
    });

    it('while never is on the box is off, and turning never off brings back ten minutes', async () => {
      const { onCommand } = renderSettings({ ...DEFAULT_VIEW_SETTINGS, protectedIdleLockMinutes: 'never' });

      expect(minutesBox().disabled).toBe(true);
      expect(minutesBox().value).toBe('10');
      expect(neverBox().checked).toBe(true);
      await userEvent.click(neverBox());
      expect(onCommand).toHaveBeenCalledWith({ kind: 'setProtectedIdleLockMinutes', minutes: 10 });
    });

    it('hiding protected notes from screen capture is on by default and turned off with its checkbox', async () => {
      const { onCommand } = renderSettings();
      const hiddenFromCapture = section().getByRole<HTMLInputElement>('checkbox', {
        name: 'Hide protected notes from screen capture',
      });

      expect(hiddenFromCapture.checked).toBe(true);
      await userEvent.click(hiddenFromCapture);

      expect(hiddenFromCapture.getAttribute('aria-describedby')).toBe(
        'setting-protectedHiddenFromCapture-description',
      );
      expect(onCommand).toHaveBeenCalledWith({ kind: 'toggleProtectedContentHiddenFromCapture' });
    });

    it('what protection covers follows the protected notes settings, reached by keyboard and opened with Enter', async () => {
      renderSettings();
      section().getByRole('checkbox', { name: 'Hide protected notes from screen capture' }).focus();

      await userEvent.tab();
      await userEvent.keyboard('{Enter}');

      const disclosure = section().getByRole('button', { name: 'What protection covers' });
      expect(globalThis.document.activeElement).toBe(disclosure);
      expect(disclosure.getAttribute('aria-expanded')).toBe('true');
      expect(section().getByRole('heading', { level: 4, name: 'What it covers' })).toBeTruthy();
      expect(section().getByRole('heading', { level: 4, name: 'What Lock does' })).toBeTruthy();
      expect(section().getByRole('heading', { level: 4, name: 'What it does not cover' })).toBeTruthy();
    });

    it('searching for words of the help shows it open in the Protected notes section', async () => {
      renderSettings();

      await userEvent.type(screen.getByRole('searchbox', { name: 'Search settings' }), 'crash dumps');

      const disclosure = section().getByRole('button', { name: 'What protection covers' });
      expect(disclosure.getAttribute('aria-expanded')).toBe('true');
      expect(
        section().queryByRole('checkbox', { name: 'Hide protected notes from screen capture' }),
      ).toBeNull();
      expect(screen.queryByRole('region', { name: 'Appearance' })).toBeNull();
    });

    it('a search that finds only the help shows the Protected notes section with the help alone', async () => {
      renderSettings();

      await userEvent.type(screen.getByRole('searchbox', { name: 'Search settings' }), 'Credential Manager');

      expect(
        screen.getAllByRole('heading', { level: 3 }).map((heading) => heading.textContent.trim()),
      ).toEqual(['Protected notes']);
      expect(section().queryByRole('spinbutton')).toBeNull();
      expect(section().queryByRole('checkbox')).toBeNull();
      expect(
        section().getByRole('button', { name: 'What protection covers' }).getAttribute('aria-expanded'),
      ).toBe('true');
    });

    it('a search that finds neither its settings nor the help hides the Protected notes section', async () => {
      renderSettings();

      await userEvent.type(screen.getByRole('searchbox', { name: 'Search settings' }), 'zebra');

      expect(screen.queryByRole('region', { name: 'Protected notes' })).toBeNull();
      expect(screen.queryByRole('button', { name: 'What protection covers' })).toBeNull();
    });

    it('the help stays closed when the search finds only a protected notes setting', async () => {
      renderSettings();

      await userEvent.type(screen.getByRole('searchbox', { name: 'Search settings' }), 'idle');

      expect(neverBox()).toBeTruthy();
      expect(
        section().getByRole('button', { name: 'What protection covers' }).getAttribute('aria-expanded'),
      ).toBe('false');
    });

    it('the help stays closed while no search is typed', () => {
      renderSettings();

      const disclosure = section().getByRole('button', { name: 'What protection covers' });

      expect(disclosure.getAttribute('aria-expanded')).toBe('false');
    });
  });

  it('closes with Escape', async () => {
    const { onClose } = renderSettings();

    await userEvent.keyboard('{Escape}');

    expect(onClose).toHaveBeenCalledOnce();
  });

  it('opens in the shared frame with only the header close, since every setting applies at once', async () => {
    const { onClose } = renderSettings();
    const close = screen.getByRole('button', { name: 'Close' });

    await userEvent.click(close);

    expect(close.title).toBe('Close (Esc)');
    expect(close.closest('header')).not.toBeNull();
    expect(screen.queryByRole('button', { name: 'Cancel' })).toBeNull();
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('enter in the search box closes nothing', async () => {
    const { onClose } = renderSettings();

    await userEvent.type(screen.getByRole('searchbox', { name: 'Search settings' }), 'theme{Enter}');

    expect(onClose).not.toHaveBeenCalled();
  });
});
