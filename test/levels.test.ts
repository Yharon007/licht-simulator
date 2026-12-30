import { describe, expect, it } from 'vitest';
import { AMBIENT, levelIndex, paintLevels } from '../src/view/levels';

describe('Mal-Stufen', () => {
  it.each([3, 4, 5, 6])('%i Stufen: jede hat einen Namen und wird bei steigendem Licht erreicht', (count) => {
    const levels = paintLevels(count);
    expect(levels).toHaveLength(count);
    const reached = Array.from({ length: 500 }, (_, i) => levelIndex(AMBIENT + (i / 499) * (1 - AMBIENT), count));
    expect([...new Set(reached)]).toEqual(levels.map((_, i) => i));
  });

  it('die gezeigte Helligkeit einer Stufe liegt in der Stufe selbst', () => {
    for (const count of [3, 4, 5, 6]) {
      paintLevels(count).forEach((level, i) => expect(levelIndex(level.light, count)).toBe(i));
    }
  });
});
