import { DEFAULT_VIEW_SETTINGS } from '@mdx/core';
import { describe, expect, it } from 'vitest';
import { applyViewCommand, isViewCommand } from './viewCommands';

describe('view commands', () => {
  it('changes zoom, theme, reading width, typography and sidebar visibility', () => {
    const zoomed = applyViewCommand(DEFAULT_VIEW_SETTINGS, { kind: 'zoomIn' });
    const themed = applyViewCommand(zoomed, { kind: 'setTheme', theme: 'dark' });
    const widened = applyViewCommand(themed, { kind: 'setReadingWidth', readingWidth: 'full' });
    const restyled = applyViewCommand(widened, { kind: 'setTypography', typography: 'academic' });
    const withoutSidebar = applyViewCommand(restyled, { kind: 'toggleSidebar' });

    expect(withoutSidebar).toEqual({
      theme: 'dark',
      zoomPercent: 110,
      readingWidth: 'full',
      typography: 'academic',
      language: 'system',
      isSidebarVisible: false,
      sidebarView: 'explorer',
      isStatusBarVisible: true,
      isToolbarVisible: true,
      isBreadcrumbsVisible: true,
      collapsedExplorerSections: [],
      explorerSectionHeights: {},
      panelWidths: {},
      isPreviewBesideEditor: false,
      editorSharePercent: 50,
      kindSwitcher: 'both',
      wheelDock: 'bottomInlineEnd',
      isWheelOpenedAtPointer: false,
      isWheelButtonInStatusBar: false,
      editingMode: 'richText',
      isSlashMenuInRichText: true,
      isSlashMenuInSource: false,
      isSpellCheckedInRichText: true,
      isSpellCheckedInSource: false,
      isNoteDeletionConfirmed: true,
      isNoteLinkUpdateConfirmed: true,
      isShowingHiddenCharacters: false,
      automaticInjectionCheck: 'agentContext',
      ctrlWheelAction: 'moveBetweenFiles',
      protectedIdleLockMinutes: 10,
      isProtectedContentHiddenFromCapture: true,
      remoteImages: 'ask',
      webDocumentCacheLimitMegabytes: 100,
    });
    expect(applyViewCommand(withoutSidebar, { kind: 'resetZoom' }).zoomPercent).toBe(100);
    expect(applyViewCommand(withoutSidebar, { kind: 'zoomOut' }).zoomPercent).toBe(100);
  });

  it('hides the side bar whatever it shows, and shows the same view again', () => {
    const outline = { ...DEFAULT_VIEW_SETTINGS, sidebarView: 'outline' as const };

    const hidden = applyViewCommand(outline, { kind: 'hideSidebar' });
    const shown = applyViewCommand(hidden, { kind: 'showSidebar' });

    expect(hidden).toMatchObject({ isSidebarVisible: false, sidebarView: 'outline' });
    expect(shown).toMatchObject({ isSidebarVisible: true, sidebarView: 'outline' });
  });

  it('sets the zoom to a chosen step', () => {
    expect(applyViewCommand(DEFAULT_VIEW_SETTINGS, { kind: 'setZoom', zoomPercent: 150 }).zoomPercent).toBe(
      150,
    );
  });

  it('shows and hides the breadcrumbs, and shows a side bar view', () => {
    const withoutBreadcrumbs = applyViewCommand(DEFAULT_VIEW_SETTINGS, { kind: 'toggleBreadcrumbs' });
    const hidden = { ...DEFAULT_VIEW_SETTINGS, isSidebarVisible: false };

    expect(withoutBreadcrumbs.isBreadcrumbsVisible).toBe(false);
    expect(applyViewCommand(hidden, { kind: 'showSidebarView', sidebarView: 'explorer' })).toMatchObject({
      isSidebarVisible: true,
      sidebarView: 'explorer',
    });
  });

  it('shows the Explorer from the menu the same way as from the activity bar, even while Search is shown', () => {
    const searching = { ...DEFAULT_VIEW_SETTINGS, sidebarView: 'search' as const };

    expect(applyViewCommand(searching, { kind: 'toggleSidebar' })).toMatchObject({
      isSidebarVisible: true,
      sidebarView: 'explorer',
    });
  });

  it('shows the outline in the side bar and hides it again', () => {
    const outline = applyViewCommand(DEFAULT_VIEW_SETTINGS, { kind: 'toggleOutline' });

    expect(outline).toMatchObject({ isSidebarVisible: true, sidebarView: 'outline' });
    expect(applyViewCommand(outline, { kind: 'toggleOutline' }).isSidebarVisible).toBe(false);
  });

  it('shows and hides the status bar', () => {
    const withoutToolbar = applyViewCommand(DEFAULT_VIEW_SETTINGS, { kind: 'toggleToolbar' });
    expect(withoutToolbar.isToolbarVisible).toBe(false);
    expect(applyViewCommand(withoutToolbar, { kind: 'toggleToolbar' }).isToolbarVisible).toBe(true);

    const withoutStatusBar = applyViewCommand(DEFAULT_VIEW_SETTINGS, { kind: 'toggleStatusBar' });

    expect(withoutStatusBar.isStatusBarVisible).toBe(false);
    expect(applyViewCommand(withoutStatusBar, { kind: 'toggleStatusBar' }).isStatusBarVisible).toBe(true);
  });

  it('collapses and expands an Explorer section', () => {
    const collapsed = applyViewCommand(DEFAULT_VIEW_SETTINGS, {
      kind: 'toggleExplorerSection',
      section: 'folders',
    });

    expect(collapsed.collapsedExplorerSections).toEqual(['folders']);
  });

  it('tells view commands apart from document commands', () => {
    expect(isViewCommand({ kind: 'zoomIn' })).toBe(true);
    expect(isViewCommand({ kind: 'closeActiveTab' })).toBe(false);
  });

  it('resizes side panels, returns them to their default width and sets the editor share', () => {
    const resized = applyViewCommand(DEFAULT_VIEW_SETTINGS, {
      kind: 'resizePanel',
      panel: 'explorer',
      widthPx: 300,
    });
    const shared = applyViewCommand(resized, { kind: 'setEditorShare', sharePercent: 70 });

    expect(shared.panelWidths).toEqual({ explorer: 300 });
    expect(shared.editorSharePercent).toBe(70);
    expect(applyViewCommand(shared, { kind: 'resetPanelWidth', panel: 'explorer' }).panelWidths).toEqual({});
  });

  it('chooses how kinds are switched and where the control wheel opens', () => {
    const barOnly = applyViewCommand(DEFAULT_VIEW_SETTINGS, { kind: 'setKindSwitcher', kindSwitcher: 'bar' });
    const docked = applyViewCommand(barOnly, { kind: 'setWheelDock', wheelDock: 'bottomInlineStart' });

    expect(docked.kindSwitcher).toBe('bar');
    expect(docked.wheelDock).toBe('bottomInlineStart');
  });

  it('turns opening the wheel at the pointer and its status bar button on and off', () => {
    const atPointer = applyViewCommand(DEFAULT_VIEW_SETTINGS, { kind: 'toggleWheelOpenedAtPointer' });
    const withButton = applyViewCommand(atPointer, { kind: 'toggleWheelButtonInStatusBar' });

    expect(withButton.isWheelOpenedAtPointer).toBe(true);
    expect(withButton.isWheelButtonInStatusBar).toBe(true);
    expect(
      applyViewCommand(withButton, { kind: 'toggleWheelButtonInStatusBar' }).isWheelButtonInStatusBar,
    ).toBe(false);
  });

  it('sets the idle lock time of protected notes, or turns it off', () => {
    const oneMinute = applyViewCommand(DEFAULT_VIEW_SETTINGS, {
      kind: 'setProtectedIdleLockMinutes',
      minutes: 1,
    });
    const never = applyViewCommand(oneMinute, { kind: 'setProtectedIdleLockMinutes', minutes: 'never' });

    expect(oneMinute.protectedIdleLockMinutes).toBe(1);
    expect(never.protectedIdleLockMinutes).toBe('never');
  });

  it('keeps the idle lock time when asked for one outside 1 to 120 whole minutes', () => {
    const kept = [0, 121, 2.5, Number.NaN].map(
      (minutes) =>
        applyViewCommand(DEFAULT_VIEW_SETTINGS, { kind: 'setProtectedIdleLockMinutes', minutes })
          .protectedIdleLockMinutes,
    );

    expect(kept).toEqual([10, 10, 10, 10]);
  });

  it('sets how many megabytes the offline copies of web documents may take', () => {
    const limits = [0, 250, 1000].map(
      (megabytes) =>
        applyViewCommand(DEFAULT_VIEW_SETTINGS, { kind: 'setWebDocumentCacheLimit', megabytes })
          .webDocumentCacheLimitMegabytes,
    );

    expect(limits).toEqual([0, 250, 1000]);
  });

  it('keeps the cache limit when asked for one outside 0 to 1000 whole megabytes', () => {
    const kept = [-1, 1001, 2.5, Number.NaN].map(
      (megabytes) =>
        applyViewCommand(DEFAULT_VIEW_SETTINGS, { kind: 'setWebDocumentCacheLimit', megabytes })
          .webDocumentCacheLimitMegabytes,
    );

    expect(kept).toEqual([100, 100, 100, 100]);
  });

  it('chooses whether each web document is asked about before its pictures load', () => {
    const chosen = (['always', 'ask'] as const).map(
      (remoteImages) =>
        applyViewCommand(DEFAULT_VIEW_SETTINGS, { kind: 'setRemoteImages', remoteImages }).remoteImages,
    );

    expect(chosen).toEqual(['always', 'ask']);
  });

  it('turns keeping protected content out of screen capture off and on again', () => {
    const shownToCapture = applyViewCommand(DEFAULT_VIEW_SETTINGS, {
      kind: 'toggleProtectedContentHiddenFromCapture',
    });
    const hiddenAgain = applyViewCommand(shownToCapture, { kind: 'toggleProtectedContentHiddenFromCapture' });

    expect(shownToCapture.isProtectedContentHiddenFromCapture).toBe(false);
    expect(hiddenAgain.isProtectedContentHiddenFromCapture).toBe(true);
  });

  it('asks before updating note links until asking is turned off', () => {
    const withoutAsking = applyViewCommand(DEFAULT_VIEW_SETTINGS, {
      kind: 'toggleNoteLinkUpdateConfirmation',
    });

    expect(DEFAULT_VIEW_SETTINGS.isNoteLinkUpdateConfirmed).toBe(true);
    expect(withoutAsking.isNoteLinkUpdateConfirmed).toBe(false);
  });
});
