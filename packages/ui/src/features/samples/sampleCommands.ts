import type { Typography } from '@mdx/core';
import type { SampleId } from './sampleDocuments';

export type SampleCommand =
  | { readonly kind: 'openSample'; readonly sample: SampleId }
  /** Opens the document styles sample and shows it in this style. */
  | { readonly kind: 'openStyleSample'; readonly typography: Typography }
  | { readonly kind: 'undoStyleSample'; readonly change: StyleChange };

/** What opening a style sample changed, so Undo touches that setting only while it is as it was left. */
export interface StyleChange {
  readonly previous: Typography;
  readonly chosen: Typography;
  /** The workspace whose own style was changed; absent when the app setting was. */
  readonly overridingWorkspaceId?: string;
}
