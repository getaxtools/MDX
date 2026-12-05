import type { ViewSettings } from '@mdx/core';
import type { MessageKey, Translator } from '@mdx/i18n';
import type { ContextMenuItem } from '../../components/ContextMenuItem';
import type { DocumentMode } from '../editing/editingCommands';
import { shortcutLabelFor } from '../shortcuts/commandShortcuts';
import type { ViewerCommand } from '../viewer/viewerCommands';
import { viewOptionMenus, type ViewOptionMenuId } from './viewOptionMenus';

export type DocumentButtonId = 'open' | 'favourite' | DocumentMode;
export type DocumentToolbarActionId = DocumentButtonId | ViewOptionMenuId;

/** The islands from left to right; when the toolbar is too narrow the last ones move into More options. */
export const DOCUMENT_TOOLBAR_ISLANDS: readonly (readonly DocumentToolbarActionId[])[] = [
  ['open', 'favourite'],
  ['preview', 'edit', 'split'],
  ['theme', 'textWidth', 'documentStyle'],
];

export const DOCUMENT_BUTTON_COMMANDS: Readonly<Record<DocumentButtonId, ViewerCommand>> = {
  open: { kind: 'openDocuments' },
  favourite: { kind: 'toggleFavourite' },
  preview: { kind: 'showDocumentMode', mode: 'preview' },
  edit: { kind: 'showDocumentMode', mode: 'edit' },
  split: { kind: 'showDocumentMode', mode: 'split' },
};

/** The modes of the segmented control, in the order they are drawn. */
export const DOCUMENT_MODES: readonly DocumentMode[] = ['preview', 'edit', 'split'];

export const DOCUMENT_MODE_LABEL_KEYS: Readonly<Record<DocumentMode, MessageKey>> = {
  preview: 'toolbar.preview',
  edit: 'toolbar.edit',
  split: 'toolbar.previewBeside',
};

/** A mode button's tooltip names the shortcut that reaches its mode. */
const SHORTCUT_COMMANDS: Readonly<Partial<Record<DocumentButtonId, ViewerCommand>>> = {
  preview: { kind: 'toggleEditing' },
  edit: { kind: 'toggleEditing' },
  split: { kind: 'togglePreviewBesideEditor' },
};

export function documentButtonShortcut(id: DocumentButtonId, translator: Translator): string | undefined {
  return shortcutLabelFor(SHORTCUT_COMMANDS[id] ?? DOCUMENT_BUTTON_COMMANDS[id], translator);
}

export function documentModeOf(isEditing: boolean, isPreviewBesideEditor: boolean): DocumentMode {
  if (!isEditing) return 'preview';
  return isPreviewBesideEditor ? 'split' : 'edit';
}

export interface DocumentToolbarState {
  readonly viewSettings: ViewSettings;
  readonly hasDocument: boolean;
  readonly canBeFavourite: boolean;
  readonly isFavourite: boolean;
  readonly isEditing: boolean;
}

export function isDocumentButton(id: DocumentToolbarActionId): id is DocumentButtonId {
  return Object.hasOwn(DOCUMENT_BUTTON_COMMANDS, id);
}

function buttonItem(
  id: DocumentButtonId,
  state: DocumentToolbarState,
  translator: Translator,
): ContextMenuItem<DocumentToolbarActionId> {
  const shownMode = documentModeOf(state.isEditing, state.viewSettings.isPreviewBesideEditor);
  const modeItem = (mode: DocumentMode) => ({
    label: translator.translate(DOCUMENT_MODE_LABEL_KEYS[mode]),
    isChecked: mode === shownMode,
    isDisabled: !state.hasDocument,
  });
  const items: Record<DocumentButtonId, Omit<ContextMenuItem<DocumentToolbarActionId>, 'id'>> = {
    open: { label: translator.translate('toolbar.open') },
    favourite: {
      label: translator.translate('favourites.toggle'),
      isChecked: state.isFavourite,
      isDisabled: !state.canBeFavourite,
    },
    preview: modeItem('preview'),
    edit: modeItem('edit'),
    split: modeItem('split'),
  };
  return { id, ...items[id], shortcut: documentButtonShortcut(id, translator) };
}

/** The actions of the hidden islands in toolbar order, each island after the first behind a separator. */
export function moreOptionsItems(
  hiddenIslands: readonly (readonly DocumentToolbarActionId[])[],
  state: DocumentToolbarState,
  translator: Translator,
): ContextMenuItem<DocumentToolbarActionId>[] {
  const viewMenus = viewOptionMenus(state.viewSettings, translator);
  return hiddenIslands.flatMap((island, islandIndex) =>
    island.map((id, index) => ({
      ...(isDocumentButton(id)
        ? buttonItem(id, state, translator)
        : { id, label: viewMenus.find((menu) => menu.id === id)?.label ?? id }),
      hasSeparatorBefore: islandIndex > 0 && index === 0,
    })),
  );
}
