import type {
  AddressRequestListener,
  DocumentRequestListener,
  DocumentRequestsPort,
} from '../DocumentRequestsPort';

export class InMemoryDocumentRequests implements DocumentRequestsPort {
  private readonly listeners = new Set<DocumentRequestListener>();
  private readonly addressListeners = new Set<AddressRequestListener>();
  pickedPaths: readonly string[] = [];
  startupAddresses: readonly string[] = [];
  /** How many address listeners were in place when the startup addresses were taken. */
  addressListenersAtStartupTake: number | undefined;

  constructor(private startupPaths: readonly string[] = []) {}

  pickDocuments(): Promise<readonly string[]> {
    return Promise.resolve(this.pickedPaths);
  }

  takeStartupDocuments(): Promise<readonly string[]> {
    const paths = this.startupPaths;
    this.startupPaths = [];
    return Promise.resolve(paths);
  }

  onDocumentsRequested(listener: DocumentRequestListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  takeStartupAddresses(): Promise<readonly string[]> {
    const addresses = this.startupAddresses;
    this.startupAddresses = [];
    this.addressListenersAtStartupTake = this.addressListeners.size;
    return Promise.resolve(addresses);
  }

  onAddressesRequested(listener: AddressRequestListener): Promise<() => void> {
    this.addressListeners.add(listener);
    return Promise.resolve(() => this.addressListeners.delete(listener));
  }

  requestDocuments(paths: readonly string[]): void {
    for (const listener of this.listeners) listener(paths);
  }

  requestAddresses(addresses: readonly string[]): void {
    for (const listener of this.addressListeners) listener(addresses);
  }

  listenerCount(): number {
    return this.listeners.size;
  }
}
