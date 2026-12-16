import {
  runCharacterCheck,
  runInjectionCheck,
  type InjectionCheckRequest,
  type InjectionCheckResult,
} from '@mdx/core';
import { collectDocumentStructure } from '@mdx/renderer';
import { isCheckedForCharactersOnly } from './charactersOnlyCheck';

export { CHARACTERS_ONLY_LENGTH } from './charactersOnlyCheck';

/** Runs the check where it is called: inline for small documents, or inside the check worker. */
export function checkInjectionText(request: InjectionCheckRequest): InjectionCheckResult {
  if (isCheckedForCharactersOnly(request.text)) return runCharacterCheck(request);
  return runInjectionCheck(request, collectDocumentStructure(request.text));
}
