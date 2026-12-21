import { describe, expect, it } from 'vitest';
import { groupMediaReactions, isMediaReaction, nextMediaReaction } from '../media.js';

describe('reacciones de la galería', () => {
  it('solo acepta la fila corta de emojis', () => {
    expect(isMediaReaction('👍')).toBe(true);
    expect(isMediaReaction('🔥')).toBe(false);
  });

  it('el mismo emoji se quita y otro lo reemplaza', () => {
    expect(nextMediaReaction(null, '❤️')).toBe('❤️');
    expect(nextMediaReaction('❤️', '❤️')).toBeNull();
    expect(nextMediaReaction('❤️', '😂')).toBe('😂');
    expect(nextMediaReaction('❤️', '🔥')).toBe('❤️');
  });

  it('agrupa por emoji, marca la propia y ordena los nombres', () => {
    expect(
      groupMediaReactions([
        { emoji: '😂', name: 'Zoe', mine: false },
        { emoji: '👍', name: 'Beto', mine: true },
        { emoji: '👍', name: 'Ana', mine: false },
        { emoji: '🔥', name: 'Cata', mine: false },
      ]),
    ).toEqual([
      { emoji: '👍', count: 2, mine: true, names: ['Ana', 'Beto'] },
      { emoji: '😂', count: 1, mine: false, names: ['Zoe'] },
    ]);
  });
});
