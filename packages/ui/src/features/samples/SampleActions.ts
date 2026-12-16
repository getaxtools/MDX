import type { Typography, ViewerSession } from '@mdx/core';
import type { MessageKey, Translator } from '@mdx/i18n';
import type { ViewerCommand } from '../viewer/viewerCommands';
import type { NoticeAction } from '../viewer/ViewerController';
import { loadSampleText, sampleDocumentName, type SampleId } from './sampleDocuments';
import type { SampleCommand, StyleChange } from './sampleCommands';

export interface SampleActionsDependencies {
  readonly session: ViewerSession;
  readonly translator: Translator;
  readonly closeDialog: () => void;
  readonly execute: (command: ViewerCommand) => Promise<void>;
  readonly showNotice: (
    key: MessageKey,
    values?: Record<string, string>,
    actions?: readonly NoticeAction[],
  ) => void;
}

type CommandOf<Kind extends SampleCommand['kind']> = Extract<SampleCommand, { readonly kind: Kind }>;

/** Opens the bundled samples, each as a new document shown in the preview. */
export class SampleActions {
  constructor(private readonly dependencies: SampleActionsDependencies) {}

  /** False, with a notice, when the sample could not be read. */
  async open(sample: SampleId): Promise<boolean> {
    const { session, translator, closeDialog, showNotice } = this.dependencies;
    try {
      const text = await loadSampleText(sample);
      closeDialog();
      session.openUntitledDocument(text, () => sampleDocumentName(sample, translator), { isSample: true });
      return true;
    } catch {
      showNotice('samples.openFailed');
      return false;
    }
  }

  async openInStyle({ typography }: CommandOf<'openStyleSample'>): Promise<void> {
    if (!(await this.open('documentStyles'))) return;
    const previous = this.shownTypography();
    if (previous === typography) return;
    await this.dependencies.execute({ kind: 'setTypography', typography });
    const overridingWorkspaceId = this.overridingWorkspaceId();
    this.offerUndo({
      previous,
      chosen: typography,
      ...(overridingWorkspaceId === undefined ? {} : { overridingWorkspaceId }),
    });
  }

  async undoStyle({ change }: CommandOf<'undoStyleSample'>): Promise<void> {
    const isAsLeft =
      this.shownTypography() === change.chosen &&
      this.overridingWorkspaceId() === change.overridingWorkspaceId;
    if (!isAsLeft) {
      this.dependencies.showNotice('samples.styleKept');
      return;
    }
    await this.dependencies.execute({ kind: 'setTypography', typography: change.previous });
  }

  private offerUndo(change: StyleChange): void {
    const { translator, showNotice } = this.dependencies;
    const undo: NoticeAction = {
      label: translator.translate('samples.undoStyle'),
      command: { kind: 'undoStyleSample', change },
    };
    const style = translator.translate(`menu.view.typography.${change.chosen}`);
    showNotice('samples.styleChanged', { style }, [undo]);
  }

  private shownTypography(): Typography {
    return this.dependencies.session.currentState().viewSettings.typography;
  }

  /** The shown workspace, if it has a style of its own, which is then what a change of style changes. */
  private overridingWorkspaceId(): string | undefined {
    const { session } = this.dependencies;
    const overrides = session.currentState().workspaceOverrides ?? {};
    return 'typography' in overrides ? session.shownWorkspace()?.id : undefined;
  }
}
