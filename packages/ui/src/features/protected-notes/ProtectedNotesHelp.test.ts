import { createTranslator } from '@mdx/i18n';
import { render, screen, within } from '@testing-library/svelte';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import ProtectedNotesHelp from './ProtectedNotesHelp.svelte';
import { PROTECTED_NOTES_HELP_TOPICS } from './protectedNotesHelpTopics';

function renderHelp(isOpenedBySearch = false) {
  const translator = createTranslator();
  render(ProtectedNotesHelp, { translator, isOpenedBySearch });
  return {
    translator,
    disclosure: () => screen.getByRole('button', { name: 'What protection covers' }),
  };
}

describe('ProtectedNotesHelp', () => {
  it('starts closed, and Enter on its button opens it', async () => {
    const { disclosure } = renderHelp();
    expect(disclosure().getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByRole('heading')).toBeNull();

    disclosure().focus();
    await userEvent.keyboard('{Enter}');

    expect(disclosure().getAttribute('aria-expanded')).toBe('true');
    expect(document.getElementById(disclosure().getAttribute('aria-controls') ?? '')).not.toBeNull();
  });

  it('shows every point of the help under a heading named for its topic', async () => {
    const { translator, disclosure } = renderHelp();
    await userEvent.click(disclosure());

    for (const topic of PROTECTED_NOTES_HELP_TOPICS) {
      const heading = screen.getByRole('heading', { level: 4, name: translator.translate(topic.headingKey) });
      const list = screen.getByRole('list', { name: translator.translate(topic.headingKey) });
      const items = within(list).getAllByRole('listitem');

      expect(list.getAttribute('aria-labelledby')).toBe(heading.id);
      expect(items.map((item) => item.textContent.trim())).toEqual(
        topic.points.map(
          (point) => `${translator.translate(point.termKey)} ${translator.translate(point.textKey)}`,
        ),
      );
    }
  });

  it('closes again with its button', async () => {
    const { disclosure } = renderHelp();
    await userEvent.click(disclosure());

    await userEvent.click(disclosure());

    expect(disclosure().getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByRole('heading')).toBeNull();
  });

  it('opens on its own when the settings search found words of it', () => {
    const { disclosure } = renderHelp(true);

    expect(disclosure().getAttribute('aria-expanded')).toBe('true');
  });

  it('says plainly that both keys lost means the notes are lost, and what Windows shutdown does to edits', async () => {
    const { disclosure } = renderHelp();
    await userEvent.click(disclosure());

    const help = disclosure().parentElement?.textContent ?? '';

    expect(help).toContain(
      'If you lose both, nobody can open the notes, not even the makers of MDX - except on a PC that still remembers the key with Remember on this PC.',
    );
    expect(help).toContain(
      'When Windows shuts down or you sign out, unsaved edits of protected notes are lost',
    );
  });
});
