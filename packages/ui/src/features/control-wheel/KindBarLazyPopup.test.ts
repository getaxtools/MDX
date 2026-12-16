import { WorkspaceKindsState, type WorkspaceKind } from '@mdx/core';
import { createTranslator } from '@mdx/i18n';
import { fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { tick } from 'svelte';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { LazyModule } from '../lazy-panels/LazyModule';
import KindBar from './KindBar.svelte';
import KindSettingsPopup from './KindSettingsPopup.svelte';

const popupCode = vi.hoisted((): { module: unknown } => ({ module: undefined }));

vi.mock('../viewer/viewerPanels', () => ({
  viewerPanels: {
    get kindSettings() {
      return popupCode.module;
    },
  },
}));

const REGISTRY: readonly WorkspaceKind[] = [
  { id: 'markdownViewer', availability: 'built' },
  { id: 'notes', availability: 'built' },
];

let arrive: () => void;
let fail: () => void;

beforeEach(() => {
  popupCode.module = new LazyModule(
    () =>
      new Promise((resolve, reject) => {
        arrive = () => {
          resolve(KindSettingsPopup);
        };
        fail = () => {
          reject(new Error('chunk missing'));
        };
      }),
  );
});

const gear = () => screen.getByRole('button', { name: 'Choose workspace kinds' });
const popup = () => screen.queryByRole('dialog', { name: 'Workspace kinds' });
const press = (key: string) =>
  document.activeElement?.dispatchEvent(
    new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }),
  );

async function openFromTheGear() {
  const onLoadFailed = vi.fn();
  const kinds = WorkspaceKindsState.fromSaved(
    { enabledKindIds: ['markdownViewer', 'notes'], activeKindId: 'markdownViewer' },
    REGISTRY,
  );
  render(KindBar, {
    kinds,
    kindSwitcher: 'both',
    translator: createTranslator(),
    onCommand: vi.fn(),
    onLoadFailed,
  });
  gear().focus();
  await fireEvent.click(gear());
  return { onLoadFailed };
}

describe('KindBar while the kind popup loads', () => {
  it('focuses the first switch once the popup arrives', async () => {
    await openFromTheGear();

    arrive();

    await waitFor(() => {
      expect(document.activeElement).toBe(screen.getAllByRole('switch')[0]);
    });
  });

  it('closes the popup on an Escape pressed before it arrived', async () => {
    await openFromTheGear();

    press('Escape');
    arrive();

    await waitFor(() => {
      expect(gear().getAttribute('aria-expanded')).toBe('false');
    });
    expect(popup()).toBeNull();
    expect(document.activeElement).toBe(gear());
  });

  it('leaves focus where the user moved it', async () => {
    await openFromTheGear();
    const notes = screen.getByRole('button', { name: 'Notes' });

    notes.focus();
    arrive();

    expect(await screen.findByRole('dialog', { name: 'Workspace kinds' })).toBeTruthy();
    await tick();
    expect(document.activeElement).toBe(notes);
  });

  it('stays closed when pressed outside before it arrived', async () => {
    await openFromTheGear();

    await fireEvent.pointerDown(document.body);
    arrive();
    await tick();

    expect(popup()).toBeNull();
  });

  it('closes, keeps focus on the gear and reports a popup that cannot load', async () => {
    const { onLoadFailed } = await openFromTheGear();

    fail();

    await waitFor(() => {
      expect(onLoadFailed).toHaveBeenCalledTimes(1);
    });
    expect(gear().getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(gear());
  });
});
