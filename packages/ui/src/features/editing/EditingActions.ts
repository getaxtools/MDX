import { withUnixLineBreaks, type ViewerSession } from '@mdx/core';
import type { EditorMenuCommand, EditorTextRange, SectionAction, SectionRefusal } from '@mdx/editor';
import { hasFile, isRemoteLocation, type DocumentLocation } from '@mdx/platform';
import type { DocumentEditing } from './DocumentEditing';
import type { EditorRequest } from './editingCommands';

export interface EditingCallbacks {
  /** Editing state changed in a way the window shows, such as a tab's unsaved dot. */
  readonly onChange: () => void;
  /** A document with unsaved changes was changed on disk by another program. */
  readonly onConflict: (location: DocumentLocation) => void;
  /** A document opened in the editor, by any command. */
  readonly onEditingStarted: (location: DocumentLocation) => void;
}

/** Switching documents between preview and editing, and keeping edits and files in step. */
export class EditingActions {
  private lastRequestId = 0;
  /** The latest request per document, so a batch of reloads cannot hide one document's new text. */
  private readonly requests = new Map<string, EditorRequest>();

  constructor(
    private readonly session: ViewerSession,
    private readonly editing: DocumentEditing,
    private readonly callbacks: EditingCallbacks,
  ) {}

  /** The latest request for the active document's editor. */
  editorRequest(): EditorRequest | undefined {
    const key = this.activeLocation()?.canonicalKey;
    return key === undefined ? undefined : this.requests.get(key);
  }

  isActiveDocumentEditing(): boolean {
    return this.activeEditingDocumentKey() !== undefined;
  }

  /** The canonical key of the active document while it is being edited. */
  activeEditingDocumentKey(): string | undefined {
    const key = this.activeLocation()?.canonicalKey;
    return key !== undefined && this.editing.isEditing(key) ? key : undefined;
  }

  /** Opens the active document in the editor unless it is already there. */
  startEditingActiveDocument(): void {
    const location = this.editableActiveLocation();
    if (!location || this.editing.isEditing(location.canonicalKey)) return;
    this.startEditing(location);
    this.callbacks.onChange();
  }

  /** Opens the active document in the editor with the caret on its first line, where front matter is. */
  editActiveDocumentFromStart(): void {
    const location = this.editableActiveLocation();
    if (!location) return;
    const { canonicalKey } = location;
    if (this.editing.isEditing(canonicalKey)) {
      this.requests.set(canonicalKey, {
        id: this.nextRequestId(),
        canonicalKey,
        kind: 'revealLine',
        line: 0,
      });
    } else {
      this.session.updateTabs((tabStrip) => tabStrip.updateScrollRatio(canonicalKey, 0));
      this.startEditing(location);
    }
    this.callbacks.onChange();
  }

  private startEditing(location: DocumentLocation): void {
    this.editing.toggleEditing(location.canonicalKey);
    this.callbacks.onEditingStarted(location);
  }

  /** Shows a document's current text in its open editor, after it was changed outside the editor. */
  showCurrentTextInEditor(canonicalKey: string): void {
    if (this.editing.isEditing(canonicalKey)) this.replaceEditorText(canonicalKey);
  }

  toggleActiveDocument(): void {
    const location = this.editableActiveLocation();
    if (!location) return;
    if (this.editing.isEditing(location.canonicalKey)) this.editing.toggleEditing(location.canonicalKey);
    else this.startEditing(location);
    this.callbacks.onChange();
  }

  /** Records the editor's text; the window updates only when the document's unsaved state flips. */
  updateText(canonicalKey: string, text: string): void {
    const savedText = this.session.openedDocument(canonicalKey)?.text ?? '';
    if (this.editing.updateText(canonicalKey, text, savedText)) this.callbacks.onChange();
  }

  /** Sends a menu command to the editor; false when the active document is not being edited. */
  runEditorCommand(command: EditorMenuCommand): boolean {
    const location = this.activeLocation();
    if (!location || !this.editing.isEditing(location.canonicalKey)) return false;
    this.requests.set(location.canonicalKey, {
      id: this.nextRequestId(),
      canonicalKey: location.canonicalKey,
      kind: 'command',
      command,
    });
    this.callbacks.onChange();
    return true;
  }

  /**
   * Moves, promotes or demotes a section chosen in the outline. An open editor makes the change itself,
   * so it can be undone there; otherwise the document opens in the editor with the change unsaved.
   */
  async changeOutlineSection(line: number, action: SectionAction): Promise<SectionRefusal | undefined> {
    const location = this.editableActiveLocation();
    if (!location) return undefined;
    // The editor's code loads on first use, not at start; moving a section is such a use.
    const { changeSectionInText } = await import('@mdx/editor');
    const { canonicalKey } = location;
    const savedText = withUnixLineBreaks(this.session.openedDocument(canonicalKey)?.text ?? '');
    const change = changeSectionInText(this.editing.editedTextOf(canonicalKey) ?? savedText, line, action);
    if (change.outcome === 'refused') return change.refusal;
    if (this.editing.isEditing(canonicalKey)) {
      const id = this.nextRequestId();
      this.requests.set(canonicalKey, { id, canonicalKey, kind: 'changeSection', line, action });
    } else {
      this.startEditing(location);
      this.editing.updateText(canonicalKey, change.text, savedText);
    }
    this.callbacks.onChange();
    return undefined;
  }

  /** Inserts a snippet in the active document, opening it in the editor first when needed. */
  insertSnippet(body: string): void {
    const location = this.editableActiveLocation();
    if (!location) return;
    const { canonicalKey } = location;
    if (!this.editing.isEditing(canonicalKey)) this.startEditing(location);
    this.requests.set(canonicalKey, { id: this.nextRequestId(), canonicalKey, kind: 'insertSnippet', body });
    this.callbacks.onChange();
  }

  /**
   * Asks a document's editor to add picture links near a point, or at the caret without one; false,
   * adding nothing, once that document is no longer the active one being edited.
   */
  insertPictureLinks(
    links: readonly string[],
    {
      canonicalKey,
      point,
    }: { readonly canonicalKey: string; readonly point?: { readonly x: number; readonly y: number } },
  ): boolean {
    const location = this.activeLocation();
    if (location?.canonicalKey !== canonicalKey || !this.editing.isEditing(canonicalKey)) return false;
    this.requests.set(canonicalKey, {
      id: this.nextRequestId(),
      canonicalKey,
      kind: 'insertPictureLinks',
      links,
      ...(point ? { point } : {}),
    });
    this.callbacks.onChange();
    return true;
  }

  /** Asks the active document's editor to select a range, such as a prompt injection finding. */
  revealRange(range: EditorTextRange): void {
    const location = this.activeLocation();
    if (!location || !this.editing.isEditing(location.canonicalKey)) return;
    const { canonicalKey } = location;
    this.requests.set(canonicalKey, { id: this.nextRequestId(), canonicalKey, kind: 'revealRange', range });
    this.callbacks.onChange();
  }

  /**
   * Asks a document's editor to insert text at the selection, only while that document is still the
   * active one being edited; false otherwise.
   */
  insertPlainText(canonicalKey: string, text: string): boolean {
    if (this.activeEditingDocumentKey() !== canonicalKey) return false;
    this.requests.set(canonicalKey, {
      id: this.nextRequestId(),
      canonicalKey,
      kind: 'insertPlainText',
      text,
    });
    this.callbacks.onChange();
    return true;
  }

  revertActiveDocument(): Promise<void> {
    const location = this.activeLocation();
    return location ? this.reloadFromDisk(location.canonicalKey) : Promise.resolve();
  }

  /** Drops the unsaved changes of a document and shows the file as it is on disk now. */
  async reloadFromDisk(canonicalKey: string): Promise<void> {
    const location = this.session.openedDocument(canonicalKey)?.location;
    if (!location) return;
    this.editing.discardChanges(canonicalKey);
    if (hasFile(location)) await this.session.reloadDocuments([location.displayPath]);
    this.replaceEditorText(canonicalKey);
  }

  /** After live reload: keep edits that match the file, ask about conflicting ones, refresh the rest. */
  handleReloadedDocuments(canonicalKeys: readonly string[]): void {
    for (const canonicalKey of canonicalKeys) {
      const document = this.session.openedDocument(canonicalKey);
      const editedText = this.editing.editedTextOf(canonicalKey);
      if (!document) {
        this.warnAboutUnreadableEditedDocument(canonicalKey);
        continue;
      }
      if (editedText === undefined) {
        if (this.editing.isEditing(canonicalKey)) this.replaceEditorText(canonicalKey);
      } else if (editedText === withUnixLineBreaks(document.text)) {
        this.editing.discardChanges(canonicalKey);
      } else {
        this.callbacks.onConflict(document.location);
      }
    }
    this.callbacks.onChange();
  }

  /** The file of a document with unsaved edits could not be read again, perhaps deleted or locked. */
  private warnAboutUnreadableEditedDocument(canonicalKey: string): void {
    if (!this.editing.hasUnsavedChanges(canonicalKey)) return;
    const location = this.session
      .currentState()
      .tabStrip.tabs()
      .find((tab) => tab.location.canonicalKey === canonicalKey)?.location;
    if (location) this.callbacks.onConflict(location);
  }

  private replaceEditorText(canonicalKey: string): void {
    const text =
      this.editing.editedTextOf(canonicalKey) ??
      withUnixLineBreaks(this.session.openedDocument(canonicalKey)?.text ?? '');
    this.requests.set(canonicalKey, { id: this.nextRequestId(), canonicalKey, kind: 'replaceText', text });
    this.callbacks.onChange();
  }

  private nextRequestId(): number {
    this.lastRequestId += 1;
    return this.lastRequestId;
  }

  private activeLocation(): DocumentLocation | undefined {
    return this.session.currentState().tabStrip.activeTab()?.location;
  }

  /** The active document unless it is read-only, as a web document is. */
  private editableActiveLocation(): DocumentLocation | undefined {
    const location = this.activeLocation();
    return location && !isRemoteLocation(location) ? location : undefined;
  }
}
