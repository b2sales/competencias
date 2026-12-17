import { describe, expect, it } from 'vitest';
import { groupsFromClaims, isOrganizer } from '../groups.js';
import { assertCompetitorLinkAllowed } from '../handlers/me.js';
import { ApiError } from '../http.js';
import { shouldDeliver } from '../realtime.js';

describe('grupos de Cognito en los claims', () => {
  it('interpreta el formato de API Gateway ("[a b]")', () => {
    expect(groupsFromClaims({ 'cognito:groups': '[organizadores]' })).toEqual(['organizadores']);
    expect(groupsFromClaims({ 'cognito:groups': '[organizadores otro]' })).toEqual(['organizadores', 'otro']);
    expect(groupsFromClaims({ 'cognito:groups': '[a, b]' })).toEqual(['a', 'b']);
  });

  it('acepta una lista, JSON o un solo grupo', () => {
    expect(groupsFromClaims({ 'cognito:groups': ['organizadores'] })).toEqual(['organizadores']);
    expect(groupsFromClaims({ 'cognito:groups': '["organizadores","x"]' })).toEqual(['organizadores', 'x']);
    expect(groupsFromClaims({ 'cognito:groups': 'organizadores' })).toEqual(['organizadores']);
  });

  it('sin grupos devuelve vacío', () => {
    expect(groupsFromClaims(undefined)).toEqual([]);
    expect(groupsFromClaims({})).toEqual([]);
    expect(groupsFromClaims({ 'cognito:groups': '[]' })).toEqual([]);
    expect(groupsFromClaims({ 'cognito:groups': '' })).toEqual([]);
  });

  it('solo el grupo organizadores habilita el panel', () => {
    expect(isOrganizer({ 'cognito:groups': '[organizadores]' })).toBe(true);
    expect(isOrganizer({ 'cognito:groups': '[competidores]' })).toBe(false);
    // Un grupo que solo contiene la palabra no cuenta.
    expect(isOrganizer({ 'cognito:groups': '[no-organizadores]' })).toBe(false);
    expect(isOrganizer({ sub: 'abc', email: 'x@y.com' })).toBe(false);
    expect(isOrganizer(undefined)).toBe(false);
  });
});

describe('vincular DNI como competidor', () => {
  it('rechaza una cuenta de organizador', () => {
    expect(() => assertCompetitorLinkAllowed({ 'cognito:groups': '[organizadores]', sub: 'admin' })).toThrow(ApiError);
    try {
      assertCompetitorLinkAllowed({ 'cognito:groups': '[organizadores]' });
    } catch (err) {
      expect(err).toBeInstanceOf(ApiError);
      expect((err as ApiError).status).toBe(403);
      expect((err as ApiError).message).toMatch(/organizador/i);
    }
  });

  it('permite una cuenta sin el grupo de organizadores', () => {
    expect(() => assertCompetitorLinkAllowed({ 'cognito:groups': '[]', sub: 'comp' })).not.toThrow();
    expect(() => assertCompetitorLinkAllowed({ sub: 'comp', email: 'a@b.com' })).not.toThrow();
    expect(() => assertCompetitorLinkAllowed(undefined)).not.toThrow();
  });
});

describe('a quién le llega cada aviso en tiempo real', () => {
  it('series (all): organizador, cronometrista y competidor', () => {
    for (const role of ['organizer', 'timekeeper', 'competitor']) {
      expect(shouldDeliver(role, 'all', 'heat')).toBe(true);
    }
  });

  it('las reservas de equipos no le llegan al competidor', () => {
    expect(shouldDeliver('competitor', 'all', 'locks')).toBe(false);
    expect(shouldDeliver('timekeeper', 'all', 'locks')).toBe(true);
  });

  it('tablero (viewers): organizador y competidor, no cronometristas', () => {
    expect(shouldDeliver('organizer', 'viewers', 'board')).toBe(true);
    expect(shouldDeliver('competitor', 'viewers', 'board')).toBe(true);
    expect(shouldDeliver('timekeeper', 'viewers', 'board')).toBe(false);
  });

  it('solo organizador', () => {
    expect(shouldDeliver('organizer', 'organizer', 'board')).toBe(true);
    expect(shouldDeliver('competitor', 'organizer', 'board')).toBe(false);
  });
});
