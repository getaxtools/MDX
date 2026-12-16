import { createTranslator, englishCatalog, SUPPORTED_LOCALES } from '@mdx/i18n';
import { render, screen } from '@testing-library/svelte';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import AboutDialog from './AboutDialog.svelte';
import { INSTALLED_FEATURE_GROUPS, INSTALLED_FEATURES } from './featureRegistry';

function renderAbout() {
  const onClose = vi.fn();
  render(AboutDialog, {
    appInfo: { version: '1.2.3', dataFolder: 'C:\\Users\\Ada\\AppData\\Roaming\\getaxtools\\MDX' },
    translator: createTranslator(),
    onClose,
  });
  return { onClose };
}

describe('AboutDialog', () => {
  it('shows the version, the privacy promise and where data is stored', () => {
    renderAbout();

    const dialog = screen.getByRole('dialog', { name: 'About MDX' });

    expect(dialog.textContent).toContain('Version 1.2.3');
    expect(dialog.textContent).toContain("MDX doesn't collect or send any data about you.");
    expect(dialog.textContent).toContain('Your settings, favourites, recent files and open tabs');
    expect(dialog.textContent).toContain('C:\\Users\\Ada\\AppData\\Roaming\\getaxtools\\MDX');
    expect(dialog.textContent).toContain('Copyright © 2026 getaxtools');
  });

  it('about text: lists the user actions that make the app connect and says no data about the user is collected or sent', () => {
    renderAbout();

    const dialog = screen.getByRole('dialog', { name: 'About MDX' });

    expect(dialog.textContent).toContain(
      'MDX connects to the internet only when you open a web address, follow a link to another web document, open a web document from recent files or favourites, or refresh or fetch one again.',
    );
    expect(dialog.textContent).toContain(
      'It asks only for that document and sends no cookies or sign-in details. A refresh sends back the version tag or date the site gave for its copy. The site sees your IP address, as with any request.',
    );
    expect(dialog.textContent).toContain("MDX doesn't collect or send any data about you.");
    expect(dialog.textContent).not.toContain('no network connections');
  });

  it('says where copies of web documents are kept and what removes them', () => {
    renderAbout();

    const dialog = screen.getByRole('dialog', { name: 'About MDX' });

    expect(dialog.textContent).toContain(
      'MDX keeps copies of the web documents you open on this PC, so that open web tabs come back after a restart without the internet. Copies for open tabs are always kept; the others are removed, least recently used first, once all copies pass 100 MB. Clear All Data removes them.',
    );
  });

  it('shows where to get new versions and the source code', () => {
    renderAbout();

    const dialog = screen.getByRole('dialog', { name: 'About MDX' });

    expect(dialog.textContent).toContain('New versions and the source code: github.com/getaxtools/MDX');
  });

  it('says that MDX reads the spec folder layouts without being affiliated with their authors', () => {
    renderAbout();

    const dialog = screen.getByRole('dialog', { name: 'About MDX' });

    expect(dialog.textContent).toContain(
      'MDX reads these folder layouts. It is not affiliated with or endorsed by their authors.',
    );
  });

  it('lists the features of this version in named groups', () => {
    renderAbout();

    const editing = screen.getByRole('list', { name: 'Editing' });

    expect(screen.getAllByRole('list')).toHaveLength(INSTALLED_FEATURE_GROUPS.length);
    expect(editing.textContent).toContain('Paste cells from Excel as a Markdown table');
  });

  it('lists every installed feature once across the groups', () => {
    renderAbout();

    const listedFeatures = screen.getAllByRole('list').flatMap((list) => [...list.children]);

    expect(listedFeatures).toHaveLength(INSTALLED_FEATURES.length);
  });

  it('counts the display languages that Settings offers', () => {
    renderAbout();

    const languages = screen.getByRole('list', { name: 'Languages and text' });

    expect(languages.textContent).toContain(
      `Menus, dialogs and messages in ${String(SUPPORTED_LOCALES.length)} languages`,
    );
  });

  it('names every group and installed feature with a message from the catalog, once', () => {
    const ids = INSTALLED_FEATURES.map((feature) => feature.id);
    const labelKeys = [
      ...INSTALLED_FEATURE_GROUPS.map((group) => group.labelKey),
      ...INSTALLED_FEATURES.map((feature) => feature.labelKey),
    ];

    expect(labelKeys.filter((key) => !Object.hasOwn(englishCatalog, key))).toEqual([]);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('moves focus to the close button and closes with it', async () => {
    const { onClose } = renderAbout();
    const closeButton = screen.getByRole('button', { name: 'Close' });

    expect(document.activeElement).toBe(closeButton);
    await userEvent.click(closeButton);

    expect(onClose).toHaveBeenCalledOnce();
  });

  it('closes with Escape', async () => {
    const { onClose } = renderAbout();

    await userEvent.keyboard('{Escape}');

    expect(onClose).toHaveBeenCalledOnce();
  });
});
