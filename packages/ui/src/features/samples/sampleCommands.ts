import type { SampleId } from './sampleDocuments';

export interface SampleCommand {
  readonly kind: 'openSample';
  readonly sample: SampleId;
}
