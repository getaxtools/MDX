import type { AddressRequestListener, DocumentRequestListener, DocumentRequestsPort } from '@mdx/platform';
import { ADDRESS_REQUESTS_EVENT, OPEN_DOCUMENTS_EVENT, tauriCommands } from './tauriCommands';
import { listenInThisWindow, listenInThisWindowWhenReady } from './windowEvents';

export class TauriDocumentRequests implements DocumentRequestsPort {
  pickDocuments(): Promise<readonly string[]> {
    return tauriCommands.pickDocuments();
  }

  takeStartupDocuments(): Promise<readonly string[]> {
    return tauriCommands.takeStartupDocuments();
  }

  onDocumentsRequested(listener: DocumentRequestListener): () => void {
    return listenInThisWindow<string[]>(OPEN_DOCUMENTS_EVENT, (event) => listener(event.payload));
  }

  takeStartupAddresses(): Promise<readonly string[]> {
    return tauriCommands.takeStartupAddresses();
  }

  async onAddressesRequested(listener: AddressRequestListener): Promise<() => void> {
    const unlisten = await listenInThisWindowWhenReady<string[]>(ADDRESS_REQUESTS_EVENT, (event) =>
      listener(event.payload),
    );
    return () => unlisten();
  }
}
