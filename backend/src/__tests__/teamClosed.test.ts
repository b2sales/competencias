import { describe, expect, it } from 'vitest';
import { isTeamResultClosed } from '../domain.js';

describe('posta cerrada', () => {
  it('solo está cerrada si el resultado guardado lo dice', () => {
    expect(isTeamResultClosed({ closed: true })).toBe(true);
    expect(isTeamResultClosed({ closed: false })).toBe(false);
    expect(isTeamResultClosed({})).toBe(false);
  });
});
