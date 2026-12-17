import { describe, expect, it } from 'vitest';
import { toAccountView } from '../handlers/swimmers.js';

describe('cuenta vinculada de un nadador', () => {
  it('sin ítem de cuenta no hay cuenta', () => {
    expect(toAccountView(null)).toBeNull();
    expect(toAccountView(undefined)).toBeNull();
  });

  it('devuelve mail, vinculación y último ingreso', () => {
    expect(
      toAccountView({ PK: 'SWIMMER#1', SK: 'ACCOUNT', sub: 'x', email: 'a@b.com', linkedAt: '2026-12-01T10:00:00.000Z', lastSeenAt: '2026-12-16T09:00:00.000Z' }),
    ).toEqual({ email: 'a@b.com', linkedAt: '2026-12-01T10:00:00.000Z', lastSeenAt: '2026-12-16T09:00:00.000Z' });
  });

  it('una cuenta vieja sin último ingreso ni mail igual cuenta como vinculada', () => {
    expect(toAccountView({ PK: 'SWIMMER#1', SK: 'ACCOUNT', sub: 'x', email: null })).toEqual({
      email: null,
      linkedAt: null,
      lastSeenAt: null,
    });
  });
});
