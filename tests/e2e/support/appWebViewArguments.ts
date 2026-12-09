/**
 * The webview arguments the app starts with. WebView2 joins a test's own arguments to these, so a
 * test that names them with its own records what the webview really started with.
 */
export const APP_WEBVIEW_ARGUMENTS =
  '--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection,msOneAuthWAM,msForceOneAuthWAM --autoplay-policy=no-user-gesture-required --disable-variations-seed-fetch';

export function withAppWebViewArguments(...testArguments: string[]): string {
  return [APP_WEBVIEW_ARGUMENTS, ...testArguments].join(' ');
}
