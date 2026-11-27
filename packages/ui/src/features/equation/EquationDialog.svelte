<script lang="ts">
  import {
    createFormulaField,
    type FormulaEditRequest,
    type FormulaField,
    type FormulaKind,
    type FormulaWriteOutcome,
  } from '@mdx/editor';
  import type { Translator } from '@mdx/i18n';
  import { tick, untrack } from 'svelte';
  import { editorPhrases } from '../editing/editorPhrases';
  import { equationDialogPlacement, type DialogPlacement } from './equationPlacement';
  import { EQUATION_TEMPLATE_GROUPS, type EquationTemplate } from './equationTemplates';
  import { FormulaPreviewer, type PreviewFormula, type ShownFormulaPreview } from './FormulaPreviewer';
  import {
    formulaProblemAnnouncement,
    formulaProblemText,
    isRefusalOfTheSource,
    sourceRefusalText,
    type SourceRefusal,
  } from './formulaProblemText';
  import { SUPPORTED_TEX_COMMANDS } from './supportedTexCommands';
  import TemplateGallery from './TemplateGallery.svelte';
  import type { CreateVisualFormulaEditor, VisualFormulaEditor } from './visual/visualFormulaEditor';

  interface Props {
    request: FormulaEditRequest;
    /** The kind a new formula starts with when the request names none. */
    lastKind: FormulaKind;
    translator: Translator;
    previewFormula: PreviewFormula;
    /** The user chose Inline or Display for a new formula. */
    onKindChange: (kind: FormulaKind) => void;
    /** Whether a slash after a term makes a fraction, as the user last set it. */
    isAutomaticFractionOn: boolean;
    onAutomaticFractionChange: (isOn: boolean) => void;
    /** Writes the formula, or says why the source could not be written. */
    onInsert: (formula: { readonly tex: string; readonly kind: FormulaKind }) => FormulaWriteOutcome;
    onCancel: () => void;
    /** Loads the visual formula editor, its own chunk, when the Visual tab first opens. */
    loadVisualEditor?: () => Promise<CreateVisualFormulaEditor>;
  }

  function loadVisualFormulaEditor(): Promise<CreateVisualFormulaEditor> {
    return import('./visual/visualFormulaEditor').then((module) => module.createVisualFormulaEditor);
  }

  const {
    request,
    lastKind,
    translator,
    previewFormula,
    onKindChange,
    isAutomaticFractionOn,
    onAutomaticFractionChange,
    onInsert,
    onCancel,
    loadVisualEditor = loadVisualFormulaEditor,
  }: Props = $props();

  const TITLE_ID = 'equation-dialog-title';
  const PROBLEM_ID = 'equation-dialog-problem';
  const HINT_ID = 'equation-dialog-hint';
  const PURPOSE_ID = 'equation-dialog-purpose';
  const SOURCE_TABS = ['tex', 'visual'] as const;
  type SourceTab = (typeof SOURCE_TABS)[number];

  let kind: FormulaKind = $state(untrack(() => request.kind ?? lastKind));
  let tex = $state(untrack(() => request.source));
  let shown: ShownFormulaPreview = $state({ html: undefined, problem: undefined });
  let placement: DialogPlacement = $state({ top: 0, left: 0 });
  let dialogElement: HTMLElement | undefined = $state();
  let fieldParent: HTMLElement | undefined = $state();
  let field: FormulaField | undefined;
  let isFractionOn = $state(untrack(() => isAutomaticFractionOn));
  let activeTab: SourceTab = $state('tex');
  let visualParent: HTMLElement | undefined = $state();
  let visual: VisualFormulaEditor | undefined = $state();
  let visualState: 'notLoaded' | 'loading' | 'shown' | 'unavailable' = $state('notLoaded');
  let isDestroyed = false;

  const previewer = new FormulaPreviewer(
    (source, isDisplay) => previewFormula(source, isDisplay),
    (preview) => (shown = preview),
  );
  /** Why the editor refused the source last time; cleared as soon as the source or kind changes. */
  let refusal: SourceRefusal | undefined = $state();
  const problemText = $derived(
    refusal ? sourceRefusalText(refusal, translator) : formulaProblemText(shown.problem, translator),
  );
  const announcement = $derived(
    refusal ? sourceRefusalText(refusal, translator) : formulaProblemAnnouncement(shown.problem, translator),
  );

  function insert() {
    if (tex.trim() === '') return;
    const outcome = onInsert({ tex, kind });
    refusal = isRefusalOfTheSource(outcome) ? outcome : undefined;
  }

  function chooseTemplate(template: EquationTemplate) {
    field?.insertTemplate(template.source);
  }

  function typesetSuggestion(source: string): Promise<string | undefined> {
    return previewFormula(source, false).then((preview) =>
      preview.kind === 'typeset' ? preview.html : undefined,
    );
  }

  /** An edit in the visual editor is written once into the TeX field, which does not report it back. */
  function changeFromVisual(source: string) {
    tex = source;
    refusal = undefined;
    field?.replaceText(source);
    previewer.request(source, kind === 'display');
  }

  async function openVisualEditor(parent: HTMLElement) {
    visualState = 'loading';
    try {
      const create = await loadVisualEditor();
      const opened = await create({
        parent,
        tex,
        label: translator.translate('equation.visual.label'),
        onChange: changeFromVisual,
      });
      if (isDestroyed) {
        opened.destroy();
        return;
      }
      opened.setTex(tex);
      visual = opened;
      visualState = 'shown';
      if (activeTab === 'visual') opened.focus();
    } catch {
      visualState = 'unavailable';
    }
  }

  /** The chosen tab's panel is shown first, as a hidden field cannot take the focus. */
  async function showTab(tab: SourceTab) {
    activeTab = tab;
    await tick();
    if (tab === 'tex') field?.focus();
    else if (visual) visual.focus();
    else if (visualState === 'notLoaded' && visualParent) await openVisualEditor(visualParent);
  }

  function chooseKind(chosen: FormulaKind) {
    kind = chosen;
    refusal = undefined;
    onKindChange(chosen);
    previewer.request(tex, chosen === 'display');
  }

  function focusables(): HTMLElement[] {
    const selector =
      'button:not(:disabled), input:not(:disabled), [contenteditable="true"], [role="gridcell"][tabindex="0"]';
    return dialogElement ? [...dialogElement.querySelectorAll<HTMLElement>(selector)] : [];
  }

  /** Tab stays inside the dialog, from the last control back to the first and the other way round. */
  function keepTabInside(event: KeyboardEvent) {
    if (event.defaultPrevented) return;
    const all = focusables();
    const edge = event.shiftKey ? all[0] : all.at(-1);
    if (globalThis.document.activeElement !== edge) return;
    event.preventDefault();
    (event.shiftKey ? all.at(-1) : all[0])?.focus();
  }

  function handleKeydown(event: KeyboardEvent) {
    if (event.isComposing) return;
    if (event.key === 'Tab') keepTabInside(event);
    if (event.key !== 'Escape' && !(event.key === 'Enter' && event.ctrlKey)) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.key === 'Escape') onCancel();
    else insert();
  }

  $effect(() => {
    const parent = fieldParent;
    if (!parent) return;
    field = createFormulaField({
      parent,
      text: untrack(() => tex),
      label: translator.translate('equation.source'),
      describedBy: `${PROBLEM_ID} ${HINT_ID}`,
      onChange: (text) => {
        tex = text;
        refusal = undefined;
        visual?.setTex(text);
        previewer.request(text, kind === 'display');
      },
      onInsert: insert,
      isEnterInserting: () => kind === 'inline',
      phrases: editorPhrases(translator),
      suggestions: { commands: SUPPORTED_TEX_COMMANDS, typeset: typesetSuggestion },
      isAutomaticFractionOn: () => isFractionOn,
      isFormulaTypeset: async (source, isDisplay) =>
        (await previewFormula(source, isDisplay)).kind === 'typeset',
    });
    field.focus();
    void previewer.renderNow(
      untrack(() => tex),
      untrack(() => kind) === 'display',
    );
    return () => {
      isDestroyed = true;
      previewer.stop();
      field?.destroy();
      visual?.destroy();
    };
  });

  $effect(() => {
    field?.markError(shown.problem?.kind === 'error' ? shown.problem.position : undefined);
  });

  $effect(() => {
    const bounds = dialogElement?.getBoundingClientRect();
    if (!bounds) return;
    placement = equationDialogPlacement(
      request.editedLines,
      { width: bounds.width, height: bounds.height },
      { width: globalThis.innerWidth, height: globalThis.innerHeight },
    );
  });
</script>

<div
  bind:this={dialogElement}
  class="equation-dialog"
  role="dialog"
  aria-modal="true"
  aria-labelledby={TITLE_ID}
  aria-describedby={PURPOSE_ID}
  tabindex="-1"
  style:top="{placement.top}px"
  style:left="{placement.left}px"
  style:max-height={placement.maxHeight === undefined ? undefined : `${String(placement.maxHeight)}px`}
  onkeydown={handleKeydown}
>
  <header>
    <div class="heading">
      <h2 id={TITLE_ID}>{translator.translate('equation.title')}</h2>
      <p class="purpose" id={PURPOSE_ID}>{translator.translate('equation.purpose')}</p>
    </div>
    <button
      class="close"
      aria-label={translator.translate('dialog.close.label')}
      title={translator.translate('dialog.close.tooltip')}
      onclick={onCancel}
    >
      <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
        <path d="M4 4l8 8M12 4l-8 8" />
      </svg>
    </button>
  </header>
  <div class="choices">
    <div class="segments" role="group" aria-label={translator.translate('equation.sourceTabs')}>
      {#each SOURCE_TABS as tab (tab)}
        <button
          id="equation-tab-{tab}"
          aria-pressed={activeTab === tab}
          aria-controls="equation-panel-{tab}"
          onclick={() => void showTab(tab)}
        >
          {translator.translate(tab === 'tex' ? 'equation.tab.tex' : 'equation.tab.visual')}
        </button>
      {/each}
    </div>
    <div class="segments" role="group" aria-label={translator.translate('equation.kind')}>
      {#each ['inline', 'display'] as const as choice (choice)}
        <button
          aria-pressed={kind === choice}
          disabled={request.isExisting}
          onclick={() => chooseKind(choice)}
        >
          {translator.translate(choice === 'inline' ? 'equation.inline' : 'equation.display')}
        </button>
      {/each}
    </div>
  </div>
  <div class="fields">
    <div
      id="equation-panel-tex"
      class="panel"
      role="group"
      aria-labelledby="equation-tab-tex"
      hidden={activeTab !== 'tex'}
    >
      <div class="source" bind:this={fieldParent}></div>
    </div>
    <div
      id="equation-panel-visual"
      class="panel"
      role="group"
      aria-labelledby="equation-tab-visual"
      aria-busy={visualState === 'loading'}
      hidden={activeTab !== 'visual'}
    >
      <div class="visual" bind:this={visualParent}></div>
      {#if visualState === 'unavailable'}
        <p class="problem">{translator.translate('equation.visual.unavailable')}</p>
      {/if}
      <button class="keyboard" disabled={!visual} onclick={() => visual?.showKeyboard()}>
        {translator.translate('equation.visual.keyboard')}
      </button>
    </div>
    <div class="preview" role="group" aria-label={translator.translate('equation.preview')}>
      {#if shown.html}
        <!-- eslint-disable-next-line svelte/no-at-html-tags -- the renderer typeset and sanitized it -->
        {@html shown.html}
      {/if}
    </div>
  </div>
  <p class="problem" id={PROBLEM_ID}>{problemText}</p>
  <div class="tools">
    <label>
      <input
        type="checkbox"
        bind:checked={isFractionOn}
        onchange={() => onAutomaticFractionChange(isFractionOn)}
      />
      {translator.translate('equation.automaticFractions')}
    </label>
  </div>
  <TemplateGallery
    groups={EQUATION_TEMPLATE_GROUPS}
    {translator}
    {previewFormula}
    onChoose={chooseTemplate}
  />
  <p class="visually-hidden" role="status">{announcement}</p>
  <p class="visually-hidden" id={HINT_ID}>
    {translator.translate(kind === 'inline' ? 'equation.keysHintInline' : 'equation.keysHintDisplay')}
  </p>
  <div class="actions">
    <p class="hint">{translator.translate('equation.footerHint')}</p>
    <button class="quiet" onclick={onCancel}>{translator.translate('equation.cancel')}</button>
    <button class="primary" disabled={tex.trim() === ''} onclick={insert}>
      {translator.translate('equation.insert')}
    </button>
  </div>
</div>

<style>
  .equation-dialog {
    position: fixed;
    z-index: 20;
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    box-sizing: border-box;
    width: min(48rem, calc(100vw - 2 * var(--space-2)));
    max-height: calc(100vh - 2 * var(--space-2));
    overflow-y: auto;
    container-type: inline-size;
    padding: var(--space-4);
    border: 1px solid var(--color-border);
    border-radius: var(--radius-xlarge);
    background: var(--color-surface-raised);
    box-shadow: var(--shadow-medium);
    color: var(--color-text);
    font-size: var(--text-size-body);
  }

  header {
    display: flex;
    align-items: flex-start;
    gap: var(--space-3);
  }

  .heading {
    flex: 1;
    min-width: 0;
    overflow-wrap: anywhere;
  }

  h2 {
    margin: 0;
    font-size: 1rem;
    font-weight: 600;
  }

  .purpose {
    margin: var(--space-1) 0 0;
    color: var(--color-text-secondary);
    font-size: var(--text-size-small);
  }

  .tools {
    display: flex;
    align-items: center;
    gap: var(--space-4);
  }

  .choices {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-4);
  }

  .segments {
    display: flex;
    gap: 2px;
    padding: var(--island-padding);
    border: 1px solid var(--color-border);
    border-radius: var(--island-radius);
  }

  .fields {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: var(--space-2);
  }

  /* A 640 px wide dialog, less its padding and border, since a container query measures the content box. */
  @container (min-width: 606px) {
    .fields {
      grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
    }
  }

  .panel {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
  }

  .panel[hidden] {
    display: none;
  }

  .source,
  .visual {
    border: 1px solid var(--color-border-strong);
    border-radius: var(--radius-medium);
  }

  .source:focus-within,
  .visual:focus-within {
    outline: 2px solid var(--color-focus);
  }

  .visual :global(math-field) {
    display: block;
    width: 100%;
    padding: var(--space-1) var(--space-2);
    border: none;
    background: var(--color-surface-raised);
    color: var(--color-text);
    font-size: 1.25rem;
  }

  .visual :global(math-field::part(virtual-keyboard-toggle)),
  .visual :global(math-field::part(menu-toggle)) {
    display: none;
  }

  .keyboard {
    align-self: flex-start;
  }

  .preview {
    min-height: 2.5rem;
    overflow-x: auto;
  }

  .problem {
    min-height: 1.25rem;
    margin: 0;
    color: var(--color-alert-caution);
  }

  .hint {
    margin: 0 auto 0 0;
    color: var(--color-text-secondary);
    font-size: var(--text-size-small);
  }

  .visually-hidden {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }

  .actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: flex-end;
    gap: var(--space-2);
  }

  .actions button {
    font-weight: 500;
  }

  button {
    height: 32px;
    padding: 0 var(--space-4);
    border: 1px solid var(--color-border-strong);
    border-radius: var(--radius-medium);
    background: var(--color-surface-raised);
    color: var(--color-text);
    font: inherit;
  }

  button.primary {
    border-color: var(--color-accent);
    background: var(--color-accent);
    color: var(--color-accent-text);
  }

  button.quiet,
  button.close {
    border-color: transparent;
    background: transparent;
  }

  button.close {
    display: grid;
    place-items: center;
    width: 32px;
    padding: 0;
  }

  button.close path {
    fill: none;
    stroke: currentcolor;
    stroke-linecap: round;
    stroke-width: 1.5;
  }

  button:hover:not(:disabled) {
    background: var(--color-surface-hover);
  }

  button.primary:hover:not(:disabled) {
    background: var(--color-accent-hover);
  }

  button.primary:active:not(:disabled) {
    background: var(--color-accent-pressed);
  }

  button:focus-visible {
    outline: 2px solid var(--color-focus);
  }

  .segments button {
    height: var(--island-button-size);
    padding: 0 var(--space-3);
    border-color: transparent;
    border-radius: var(--island-button-radius);
    background: none;
    color: var(--color-text-secondary);
  }

  .segments button:hover:not(:disabled, [aria-pressed='true']) {
    color: var(--color-text);
  }

  .segments button:focus-visible {
    outline-offset: -2px;
  }

  /* The accent on its own tint falls below 4.5:1 in the dark themes, so the label keeps the text colour. */
  .segments button[aria-pressed='true'] {
    border-color: var(--color-accent);
    background: var(--color-surface-selected);
    color: var(--color-text);
  }

  .segments button:disabled {
    color: var(--color-text-tertiary);
  }

  @media (forced-colors: active) {
    .problem {
      color: CanvasText;
    }

    .segments button[aria-pressed='true'],
    .segments button[aria-pressed='true']:hover:not(:disabled) {
      forced-color-adjust: none;
      border-color: Highlight;
      background: Highlight;
      color: HighlightText;
    }

    .segments button[aria-pressed='true']:focus-visible {
      outline-color: HighlightText;
    }

    .segments button[aria-pressed='true']:disabled {
      border-color: GrayText;
      background: Canvas;
      color: GrayText;
    }
  }
</style>
