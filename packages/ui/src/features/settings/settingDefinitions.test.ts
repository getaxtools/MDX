import { DEFAULT_VIEW_SETTINGS } from '@mdx/core';
import { createTranslator, englishCatalog } from '@mdx/i18n';
import { describe, expect, it } from 'vitest';
import { applyViewCommand, isViewCommand } from '../view/viewCommands';
import {
  SETTING_DEFINITIONS,
  descriptionKeyOf,
  matchingSettings,
  type SettingDefinition,
} from './settingDefinitions';

const translator = createTranslator();

function settingWithId(id: string): SettingDefinition {
  const setting = SETTING_DEFINITIONS.find((candidate) => candidate.id === id);
  if (!setting) throw new Error(`No setting ${id}`);
  return setting;
}

describe('setting definitions', () => {
  it('gives every setting a name and a description in the catalog', () => {
    const keys = SETTING_DEFINITIONS.flatMap((setting) => [setting.labelKey, setting.descriptionKey]);

    expect(keys.filter((key) => !Object.hasOwn(englishCatalog, key))).toEqual([]);
  });

  it('turns every choice into a view command that applies it', () => {
    for (const setting of SETTING_DEFINITIONS) {
      if (setting.kind !== 'choice' || setting.id === 'editingMode') continue;
      for (const choice of setting.choices(translator)) {
        const command = setting.commandFor(choice.value);
        if (!command || !isViewCommand(command)) throw new Error(`${setting.id} ${choice.value}`);

        expect(setting.valueIn(applyViewCommand(DEFAULT_VIEW_SETTINGS, command))).toBe(choice.value);
      }
    }
  });

  it('the editing mode choice asks for the mode, which a document too large for Rich text may refuse', () => {
    const editingMode = settingWithId('editingMode');
    if (editingMode.kind !== 'choice') throw new Error('editingMode');

    expect(editingMode.choices(translator).map((choice) => editingMode.commandFor(choice.value))).toEqual([
      { kind: 'setEditingMode', editingMode: 'richText' },
      { kind: 'setEditingMode', editingMode: 'source' },
    ]);
    expect(editingMode.valueIn(DEFAULT_VIEW_SETTINGS)).toBe('richText');
  });

  it('ignores a choice that does not exist', () => {
    const theme = settingWithId('theme');

    expect(theme.kind === 'choice' && theme.commandFor('neon')).toBeUndefined();
  });

  it('shows whether a panel is on and toggles it', () => {
    const outline = settingWithId('outline');
    if (outline.kind !== 'toggle' || !isViewCommand(outline.toggleCommand)) throw new Error('outline');

    const toggled = applyViewCommand(DEFAULT_VIEW_SETTINGS, outline.toggleCommand);

    expect(outline.isOnIn(DEFAULT_VIEW_SETTINGS)).toBe(false);
    expect(outline.isOnIn(toggled)).toBe(true);
  });

  it('dock corner labels read Bottom right and Bottom left in left-to-right and swap in right-to-left', () => {
    const dock = settingWithId('wheelDock');
    if (dock.kind !== 'choice') throw new Error('wheelDock');

    const labelsIn = (locale: string) =>
      dock.choices(createTranslator({ locale })).map(({ value, label }) => [value, label]);

    expect(labelsIn('en')).toEqual([
      ['bottomInlineEnd', 'Bottom right'],
      ['bottomInlineStart', 'Bottom left'],
    ]);
    expect(labelsIn('ar')).toEqual([
      ['bottomInlineEnd', 'Bottom left'],
      ['bottomInlineStart', 'Bottom right'],
    ]);
  });

  it('each workspace kind setting sends its command', () => {
    const atPointer = settingWithId('wheelAtPointer');
    const wheelButton = settingWithId('wheelButton');
    const chooseKinds = settingWithId('chooseKinds');

    expect(atPointer.kind === 'toggle' && atPointer.toggleCommand).toEqual({
      kind: 'toggleWheelOpenedAtPointer',
    });
    expect(wheelButton.kind === 'toggle' && wheelButton.toggleCommand).toEqual({
      kind: 'toggleWheelButtonInStatusBar',
    });
    expect(chooseKinds.kind === 'action' && chooseKinds.command).toEqual({
      kind: 'showWorkspaceKindSettings',
    });
  });

  it('lists the control wheel keys in the Keyboard section', () => {
    const shortcut = settingWithId('controlWheelShortcut');

    expect(shortcut).toMatchObject({
      kind: 'shortcut',
      section: 'keyboard',
      commandId: 'toggleControlWheel',
    });
  });
});

describe('matchingSettings', () => {
  const idsFor = (query: string) => matchingSettings(query, translator).map((setting) => setting.id);

  it('the idle lock time sends whole minutes from 1 to 120 or never, and nothing else', () => {
    const idleLock = settingWithId('protectedIdleLock');
    if (idleLock.kind !== 'minutes') throw new Error('protectedIdleLock');

    const commands = ([1, 120, 'never', 0, 121, 2.5] as const).map((minutes) => idleLock.commandFor(minutes));

    expect(commands).toEqual([
      { kind: 'setProtectedIdleLockMinutes', minutes: 1 },
      { kind: 'setProtectedIdleLockMinutes', minutes: 120 },
      { kind: 'setProtectedIdleLockMinutes', minutes: 'never' },
      undefined,
      undefined,
      undefined,
    ]);
    expect(idleLock.minutesIn(DEFAULT_VIEW_SETTINGS)).toBe(10);
  });

  it('finds the idle lock time by searching for its section, lock or never', () => {
    const found = (query: string) => matchingSettings(query, translator).map((setting) => setting.id);

    expect(found('protected')).toContain('protectedIdleLock');
    expect(found('lock')).toContain('protectedIdleLock');
    expect(found('never')).toContain('protectedIdleLock');
  });

  it('keeping protected content out of screen capture is a protected notes toggle, on by default', () => {
    const hiddenFromCapture = settingWithId('protectedHiddenFromCapture');
    if (hiddenFromCapture.kind !== 'toggle' || !isViewCommand(hiddenFromCapture.toggleCommand)) {
      throw new Error('protectedHiddenFromCapture');
    }

    const turnedOff = applyViewCommand(DEFAULT_VIEW_SETTINGS, hiddenFromCapture.toggleCommand);

    expect(hiddenFromCapture.section).toBe('protectedNotes');
    expect(hiddenFromCapture.isOnIn(DEFAULT_VIEW_SETTINGS)).toBe(true);
    expect(hiddenFromCapture.isOnIn(turnedOff)).toBe(false);
  });

  it('finds keeping protected content out of capture by searching for screenshot, capture or sharing', () => {
    const found = (query: string) => matchingSettings(query, translator).map((setting) => setting.id);

    expect(found('screenshot')).toContain('protectedHiddenFromCapture');
    expect(found('capture')).toContain('protectedHiddenFromCapture');
    expect(found('sharing')).toContain('protectedHiddenFromCapture');
  });

  it('lists every setting for an empty query', () => {
    expect(idsFor('  ')).toHaveLength(SETTING_DEFINITIONS.length);
  });

  it('finds settings by name, description, section or choice, ignoring case', () => {
    expect(idsFor('THEME')).toEqual(['theme']);
    expect(idsFor('serif')).toEqual(['typography']);
    expect(idsFor('layout')).toEqual([
      'explorer',
      'outline',
      'breadcrumbs',
      'toolbar',
      'statusBar',
      'previewBesideEditor',
    ]);
    expect(idsFor('dark')).toEqual(['theme']);
  });

  it('needs every word of the query to match', () => {
    expect(idsFor('reading width')).toEqual(['readingWidth']);
    expect(idsFor('reading banana')).toEqual([]);
  });

  it('finds the workspace kind settings and the wheel keys by searching for control wheel', () => {
    expect(idsFor('control wheel')).toEqual([
      'kindSwitcher',
      'wheelDock',
      'wheelAtPointer',
      'wheelButton',
      'controlWheelShortcut',
    ]);
  });

  it('ignores accents when searching', () => {
    expect(idsFor('thème')).toEqual(['theme']);
  });
});

describe('the Ctrl with the mouse wheel setting', () => {
  it('the setting offers moves between files and zooms', () => {
    const setting = settingWithId('ctrlWheel');
    if (setting.kind !== 'choice') throw new Error('not a choice');

    expect(setting.choices(translator).map((choice) => choice.label)).toEqual([
      'Moves between files',
      'Zooms',
    ]);
    expect(setting.valueIn(DEFAULT_VIEW_SETTINGS)).toBe('moveBetweenFiles');
    expect(setting.commandFor('zoom')).toEqual({ kind: 'setCtrlWheelAction', ctrlWheelAction: 'zoom' });
    expect(setting.commandFor('scroll')).toBeUndefined();
  });

  it('the zoom description names the wheel only while it zooms', () => {
    const zoom = settingWithId('zoom');
    const descriptionWith = (ctrlWheelAction: 'moveBetweenFiles' | 'zoom') =>
      translator.translate(descriptionKeyOf(zoom, { ...DEFAULT_VIEW_SETTINGS, ctrlWheelAction }));

    expect(descriptionWith('moveBetweenFiles')).not.toContain('wheel');
    expect(descriptionWith('zoom')).toContain('mouse wheel');
  });
});

describe('the spelling settings', () => {
  it('offers check spelling for each mode and a button to the language settings', () => {
    const richText = settingWithId('spellCheckInRichText');
    const source = settingWithId('spellCheckInSource');
    const languages = settingWithId('spellingLanguages');

    expect([richText.section, source.section, languages.section]).toEqual(['editing', 'editing', 'editing']);
    if (richText.kind !== 'toggle' || source.kind !== 'toggle' || languages.kind !== 'action')
      throw new Error('unexpected kinds');
    expect(richText.isOnIn(DEFAULT_VIEW_SETTINGS)).toBe(true);
    expect(source.isOnIn(DEFAULT_VIEW_SETTINGS)).toBe(false);
    expect(languages.command).toEqual({ kind: 'openLanguageSettings' });
    expect(translator.translate(languages.buttonLabelKey)).toBe('Open Language Settings');
  });
});
