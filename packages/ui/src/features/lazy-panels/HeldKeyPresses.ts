import { isAppShortcut } from '../../components/dialogKeyboard';

const MODIFIER_KEYS = new Set(['Alt', 'AltGraph', 'CapsLock', 'Control', 'Meta', 'Shift']);
const TEXT_INPUT_TYPES = new Set(['text', 'search', 'url', 'tel', 'password']);

type TextField = HTMLInputElement | HTMLTextAreaElement;

const EDITING_KEYS_WITH_COMMAND = new Set(['a', 'v', 'x', 'y', 'z', 'Backspace', 'Delete']);
const EDITING_KEYS_WITH_SHIFT = new Set(['Insert', 'Delete']);

function isEditingShortcut(event: KeyboardEvent): boolean {
  const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
  if (event.ctrlKey || event.metaKey) return EDITING_KEYS_WITH_COMMAND.has(key);
  return event.shiftKey && EDITING_KEYS_WITH_SHIFT.has(key);
}

function isHeld(event: KeyboardEvent): boolean {
  if (event.isComposing || MODIFIER_KEYS.has(event.key)) return false;
  return !isAppShortcut(event) || isEditingShortcut(event) || event.getModifierState('AltGraph');
}

function isTextField(element: Element | null): element is TextField {
  if (element instanceof HTMLTextAreaElement) return !element.readOnly;
  return element instanceof HTMLInputElement && TEXT_INPUT_TYPES.has(element.type) && !element.readOnly;
}

function isTypingKey(event: KeyboardEvent): boolean {
  const isPlainOrAltGraph =
    !(event.ctrlKey || event.altKey || event.metaKey) || event.getModifierState('AltGraph');
  return (Array.from(event.key).length === 1 || event.key === 'Backspace') && isPlainOrAltGraph;
}

interface TextChange {
  readonly text: string;
  readonly start: number;
  readonly end: number;
  readonly inputType: string;
}

function changeText(field: TextField, { text, start, end, inputType }: TextChange) {
  field.setRangeText(text, start, end, 'end');
  field.dispatchEvent(new InputEvent('input', { bubbles: true, inputType, data: text || null }));
}

/** What the key would have done in a text field that had no handler of its own for it. */
function editField(field: TextField, key: string) {
  const end = field.selectionEnd ?? field.value.length;
  const start = field.selectionStart ?? end;
  if (key === 'Backspace') {
    if (end === 0) return;
    changeText(field, {
      text: '',
      start: start === end ? end - 1 : start,
      end,
      inputType: 'deleteContentBackward',
    });
  } else {
    changeText(field, { text: key, start, end, inputType: 'insertText' });
  }
}

function copyOf(held: KeyboardEvent): KeyboardEvent {
  return new KeyboardEvent('keydown', {
    key: held.key,
    code: held.code,
    location: held.location,
    repeat: held.repeat,
    shiftKey: held.shiftKey,
    ctrlKey: held.ctrlKey,
    altKey: held.altKey,
    metaKey: held.metaKey,
    modifierAltGraph: held.getModifierState('AltGraph'),
    bubbles: true,
    cancelable: true,
  });
}

/** Plays a key it can reproduce exactly, and tells whether it did. */
function replay(held: KeyboardEvent): boolean {
  const target = document.activeElement ?? document.body;
  const isTyping = isTextField(target) && isTypingKey(held);
  if (!isTyping && held.key !== 'Escape') return false;
  const isUnhandled = target.dispatchEvent(copyOf(held));
  if (isUnhandled && isTyping) editField(target, held.key);
  return true;
}

/**
 * Holds the keys pressed while a panel's code loads and plays them to the panel once it shows:
 * typing and Backspace into its text field, and Escape. Playing stops at the first other key, such as
 * Tab, Enter or a paste, whose effect cannot be reproduced, and the keys after it are dropped. A click
 * drops all held keys.
 */
export class HeldKeyPresses {
  #held: KeyboardEvent[] = [];
  #isHolding = false;

  readonly #dropKeys = () => {
    this.#stop();
  };

  readonly #holdKey = (event: KeyboardEvent) => {
    if (!isHeld(event)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    this.#held.push(event);
  };

  hold(): void {
    if (this.#isHolding) return;
    this.#isHolding = true;
    globalThis.addEventListener('keydown', this.#holdKey, true);
    globalThis.addEventListener('pointerdown', this.#dropKeys, true);
  }

  replay(): void {
    for (const held of this.#stop()) {
      if (!replay(held)) return;
    }
  }

  release(): void {
    this.#stop();
  }

  #stop(): KeyboardEvent[] {
    globalThis.removeEventListener('keydown', this.#holdKey, true);
    globalThis.removeEventListener('pointerdown', this.#dropKeys, true);
    this.#isHolding = false;
    const held = this.#held;
    this.#held = [];
    return held;
  }
}
