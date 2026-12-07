export type DocumentRequestListener = (paths: readonly string[]) => void;
export type AddressRequestListener = (addresses: readonly string[]) => void;

export interface DocumentRequestsPort {
  pickDocuments(): Promise<readonly string[]>;
  takeStartupDocuments(): Promise<readonly string[]>;
  onDocumentsRequested(listener: DocumentRequestListener): () => void;
  /** Web addresses the app was started with, given once; listen first so none sent meanwhile is missed. */
  takeStartupAddresses(): Promise<readonly string[]>;
  /** Resolves once listening, to the function that stops it; nothing may be fetched before the user agrees. */
  onAddressesRequested(listener: AddressRequestListener): Promise<() => void>;
}
