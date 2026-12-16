import type { EditingModeSetting } from '@mdx/core';
import type { EditorMenuCommand, EditorTextRange, SectionAction } from '@mdx/editor';

/** How the active document is shown: read, in the editor, or in the editor with the preview beside it. */
export type DocumentMode = 'preview' | 'edit' | 'split';

export type EditingCommand =
  | { readonly kind: 'toggleEditing' }
  | { readonly kind: 'toggleEditingMode' }
  | { readonly kind: 'setEditingMode'; readonly editingMode: EditingModeSetting }
  | { readonly kind: 'togglePreviewBesideEditor' }
  | { readonly kind: 'showDocumentMode'; readonly mode: DocumentMode }
  | { readonly kind: 'newDocument' }
  | { readonly kind: 'runEditorCommand'; readonly command: EditorMenuCommand }
  | { readonly kind: 'pastePlainText' }
  | { readonly kind: 'revertDocument' }
  | { readonly kind: 'reloadActiveDocument' }
  | { readonly kind: 'reloadFromDisk'; readonly canonicalKey: string }
  | { readonly kind: 'overwriteChangesOnDisk'; readonly canonicalKey: string }
  | { readonly kind: 'keepEditedText' }
  | { readonly kind: 'changeOutlineSection'; readonly line: number; readonly action: SectionAction };

/** Something for the open source editor to do: run a menu command, or show text reloaded from disk. */
export type EditorRequest =
  | {
      readonly id: number;
      readonly canonicalKey: string;
      readonly kind: 'command';
      readonly command: EditorMenuCommand;
    }
  | {
      readonly id: number;
      readonly canonicalKey: string;
      readonly kind: 'replaceText';
      readonly text: string;
    }
  | {
      readonly id: number;
      readonly canonicalKey: string;
      readonly kind: 'insertPlainText';
      readonly text: string;
    }
  | {
      readonly id: number;
      readonly canonicalKey: string;
      readonly kind: 'insertSnippet';
      readonly body: string;
    }
  | {
      readonly id: number;
      readonly canonicalKey: string;
      readonly kind: 'insertPictureLinks';
      readonly links: readonly string[];
      readonly point?: { readonly x: number; readonly y: number };
    }
  | {
      readonly id: number;
      readonly canonicalKey: string;
      readonly kind: 'revealLine';
      readonly line: number;
    }
  | {
      readonly id: number;
      readonly canonicalKey: string;
      readonly kind: 'changeSection';
      readonly line: number;
      readonly action: SectionAction;
    }
  | {
      readonly id: number;
      readonly canonicalKey: string;
      readonly kind: 'revealRange';
      readonly range: EditorTextRange;
    };
