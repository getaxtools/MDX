export interface CopyWebAddressCommand {
  readonly kind: 'copyWebAddress';
  readonly canonicalKey: string;
}

export type WebDocumentCommand =
  | CopyWebAddressCommand
  | { readonly kind: 'refreshWebDocument'; readonly canonicalKey: string }
  | { readonly kind: 'fetchWebDocumentAgain'; readonly canonicalKey: string }
  | { readonly kind: 'saveWebDocumentCopy'; readonly canonicalKey: string }
  | { readonly kind: 'allowWebDocumentImages'; readonly canonicalKey: string }
  | { readonly kind: 'openSavedCopy'; readonly path: string };

/** The commands the status bar offers for the active web tab. */
export type WebDocumentStatusCommand = 'copyWebAddress' | 'refreshWebDocument' | 'saveWebDocumentCopy';
