import React, { useState } from 'react';
import chalk from 'chalk';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from 'ink-testing-library';
import CleanTextInput from '../src/components/inputs/CleanTextInput.js';

const LEFT = '\x1b[D';
const RIGHT = '\x1b[C';
const UP = '\x1b[A';
const DOWN = '\x1b[B';
const BACKSPACE = '\x7f';
const END_OF_LINE = '\x05';
const GRAPHEMES = ['x', '你', '🙂', 'e\u0301', '👍🏽', '👩‍💻', '🇨🇳'];

afterEach(cleanup);

async function createInput(initial: string, initialCursor?: number, maxWidth = 40) {
  let currentValue = initial;
  let currentCursor = -1;
  const Harness = () => {
    const [value, setValue] = useState(initial);
    return (
      <CleanTextInput
        value={value}
        onChange={(next) => { currentValue = next; setValue(next); }}
        onCursorChange={(next) => { currentCursor = next; }}
        cursorPosition={initialCursor}
        maxWidth={maxWidth}
        ignoreFocus
      />
    );
  };
  const app = render(<Harness />);
  await vi.waitFor(() => expect(currentCursor).toBe(initialCursor ?? initial.length));
  return {
    ...app,
    value: () => currentValue,
    async press(input: string, expectedCursor: number) {
      app.stdin.write(input);
      await vi.waitFor(() => expect(currentCursor).toBe(expectedCursor));
    },
  };
}

describe('CleanTextInput Unicode editing', () => {
  it.each(GRAPHEMES)('backspace removes the complete %s character', async (grapheme) => {
    const input = await createInput(`a${grapheme}b`);
    await input.press(LEFT, 1 + grapheme.length);
    await input.press(BACKSPACE, 1);
    expect(input.value()).toBe('ab');
  });

  it.each(GRAPHEMES)('arrow keys move across the complete %s character', async (grapheme) => {
    const input = await createInput(`a${grapheme}`);
    await input.press(LEFT, 1);
    await input.press(RIGHT, 1 + grapheme.length);
    await input.press(LEFT, 1);
    await input.press('X', 2);
    expect(input.value()).toBe(`aX${grapheme}`);
  });

  it('Ctrl-E stops at the last whole character before a forced wrap', async () => {
    const input = await createInput('🙂🙂X', 0, 4);
    await input.press(END_OF_LINE, 2);
  });

  it('up stops at a whole character on a shorter forced-wrap line', async () => {
    const input = await createInput('🙂🙂abcd', undefined, 4);
    await input.press(UP, 2);
  });

  it('down stops at a whole character on a shorter forced-wrap line', async () => {
    const input = await createInput('abcd\n🙂🙂X', 4, 4);
    await input.press(DOWN, 7);
  });

  it('snaps a requested cursor inside an emoji to its start', async () => {
    const onChange = vi.fn();
    const onCursorChange = vi.fn();
    const input = render(
      <CleanTextInput
        value="a🙂b"
        onChange={onChange}
        onCursorChange={onCursorChange}
        cursorPosition={2}
        ignoreFocus
      />,
    );
    await vi.waitFor(() => expect(onCursorChange).toHaveBeenLastCalledWith(1));
    input.stdin.write(BACKSPACE);
    await vi.waitFor(() => expect(onChange).toHaveBeenCalledWith('🙂b'));
  });

  it.each(['🙂', 'e\u0301', '👩‍💻'])('highlights the entire %s character under the cursor', async (grapheme) => {
    const originalColorLevel = chalk.level;
    chalk.level = 1;
    try {
      const input = await createInput(grapheme, 0);
      await vi.waitFor(() => {
        expect(input.lastFrame()).toContain(`\x1b[7m${grapheme}\x1b[27m`);
      });
    } finally {
      chalk.level = originalColorLevel;
    }
  });
});
