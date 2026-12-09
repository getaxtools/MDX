import { describe, expect, it } from 'vitest';
import { uiTestCredentialTargets } from './removeUiTestCredentials';

const LIST_OUTPUT = `
Currently stored credentials:

    Target: LegacyGeneric:target=getaxtools.MDX/protected/00112233
    Type: Generic
    User: (null)

    Target: LegacyGeneric:target=getaxtools.MDX.uitest/protected/aabbccdd
    Type: Generic
    User: (null)

    Target: WindowsLive:target=virtualapp/didlogical
    Type: Generic
`;

describe('uiTestCredentialTargets', () => {
  it('finds only the credentials the UI test app made, never the user’s own', () => {
    expect(uiTestCredentialTargets(LIST_OUTPUT)).toEqual(['getaxtools.MDX.uitest/protected/aabbccdd']);
  });

  it('finds nothing in an empty list', () => {
    expect(uiTestCredentialTargets('')).toEqual([]);
  });
});
