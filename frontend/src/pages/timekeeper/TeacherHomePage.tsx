import { useCallback, useEffect, useState } from 'react';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import { api, errorMessage } from '../../api';
import { Alert, Badge, Button, Card, Spinner } from '../../components/ui';
import { SessionBanner } from '../../components/SessionBanner';
import { clearTeacherSession, getTeacherSession } from '../../session';
import { formatDate, typeLabel } from '../../format';
import { usePolling, useThrottledCallback } from '../../hooks';
import { useRealtime } from '../../realtime';
import { personName, scheduleLabel, type TeamLockInfo, type ViewPayload } from './types';

const LOCKS_REFRESH_MS = 10_000;
const VIEW_REFRESH_MS = 30_000;
/** Con el WebSocket conectado alcanza una consulta de respaldo más espaciada. */
const CONNECTED_FACTOR = 3;

export function TeacherHomePage() {
  const navigate = useNavigate();
  const session = getTeacherSession();
  const competitionId = session?.competitionId ?? '';
  const [view, setView] = useState<ViewPayload | null>(null);
  const [locks, setLocks] = useState<TeamLockInfo[]>([]);
  // Equipos que el organizador le asignó a alguien (a esta persona o a otra).
  const [assignments, setAssignments] = useState<TeamLockInfo[]>([]);
  const [error, setError] = useState<string | null>(null);

  const loadView = useCallback(async () => {
    if (!competitionId) return;
    try {
      const data = await api.get<ViewPayload>(`/api/timekeeper/competitions/${competitionId}`);
      setView(data);
      setLocks(data.locks);
      setError(null);
    } catch (err) {
      setError(errorMessage(err));
    }
  }, [competitionId]);

  const loadLocks = useCallback(async () => {
    if (!competitionId) return;
    try {
      const data = await api.get<{ locks: TeamLockInfo[]; assignments?: TeamLockInfo[] }>(
        `/api/timekeeper/competitions/${competitionId}/locks`,
      );
      setLocks(data.locks);
      setAssignments(data.assignments ?? []);
    } catch {
      // Se conserva lo último que se mostró.
    }
  }, [competitionId]);

  const refreshView = useThrottledCallback(loadView, 1000);
  const refreshLocks = useThrottledCallback(loadLocks, 1000);

  // Avisos en vivo: cambió una serie o carril (se recarga todo) o quién cronometra un equipo (solo reservas).
  const { connected } = useRealtime({
    competitionId,
    role: 'timekeeper',
    enabled: Boolean(competitionId),
    onMessage: (message) => {
      if (message.type === 'heat') refreshView();
      if (message.type === 'locks') refreshLocks();
    },
    onConnected: refreshView,
  });
  const factor = connected ? CONNECTED_FACTOR : 1;
  usePolling(refreshLocks, LOCKS_REFRESH_MS * factor, Boolean(competitionId));

  useEffect(() => {
    void loadView();
  }, [loadView]);
  usePolling(refreshView, VIEW_REFRESH_MS * factor, Boolean(competitionId));

  function logout() {
    clearTeacherSession();
    navigate('/profesor/ingresar', { replace: true });
  }

  // En una competencia externa no hay series ni carriles asignados: se eligen los equipos en la pantalla de la ronda.
  if (view?.competition.external) {
    return <Navigate to={`/profesor/competencias/${view.competition.id}/equipos`} replace />;
  }

  const lockByTeam = new Map(locks.map((l) => [l.teamId, l]));
  const assignmentByTeam = new Map(assignments.map((a) => [a.teamId, a]));
  const myLanes = assignments.filter((a) => a.sessionId === session?.sessionId);
  // Los equipos programados van primero, por serie y carril; el resto, por nombre.
  const teams = [...(view?.teams ?? [])].sort((a, b) => {
    const sa = a.schedule;
    const sb = b.schedule;
    if (sa && sb) return sa.order - sb.order || (sa.lane ?? 99) - (sb.lane ?? 99);
    if (sa) return -1;
    if (sb) return 1;
    return a.name.localeCompare(b.name);
  });

  return (
    <div className="min-h-screen bg-slate-50">
      <header className="flex items-center justify-between bg-white px-4 py-3 shadow-sm">
        <div className="flex items-center gap-3">
          <img src="/logo.jpg" alt="Piletas Pacífico" className="h-10 w-10 object-contain" />
          <div>
            <p className="text-xs uppercase tracking-wide text-brand-700">Piletas Pacífico</p>
            <p className="font-semibold text-navy">{session ? `Hola, ${session.firstName} ${session.lastName}` : 'Cronometraje'}</p>
          </div>
        </div>
        <Button variant="ghost" size="sm" onClick={logout}>
          Salir
        </Button>
      </header>

      <main className="mx-auto max-w-xl space-y-4 p-4">
        <SessionBanner />
        {error && (
          <Alert>
            {error}
            <div className="mt-2">
              <Button size="sm" variant="secondary" onClick={logout}>
                Ingresar con otro código
              </Button>
            </div>
          </Alert>
        )}
        {!view && !error && <Spinner />}

        {view && (
          <>
            <Card>
              <h1 className="text-lg font-semibold text-slate-900">{view.competition.name}</h1>
              <p className="text-sm text-slate-500">
                {formatDate(view.competition.date)} · {view.competition.location}
              </p>
              <p className="mt-1 text-xs text-slate-500">{typeLabel(view.competition.type, view.competition.external)}</p>
            </Card>

            {myLanes.length > 0 && (
              <Card className="ring-2 ring-brand-400">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <p className="text-xs font-semibold uppercase tracking-wide text-brand-700">Asignado por el organizador</p>
                    <h2 className="text-lg font-bold text-slate-900">Tus carriles ({myLanes.length})</h2>
                    <p className="text-sm text-slate-500">Cronometrás todos juntos desde una sola pantalla.</p>
                  </div>
                  <Link to={`/profesor/competencias/${view.competition.id}/carriles`}>
                    <Button size="lg">Cronometrar mis carriles</Button>
                  </Link>
                </div>
              </Card>
            )}

            <h2 className="text-base font-semibold text-slate-900">
              {myLanes.length > 0 ? 'Otros equipos' : 'Elegí el equipo que vas a cronometrar'}
            </h2>
            {teams.length === 0 && <Alert tone="amber">Todavía no hay equipos armados para esta competencia.</Alert>}

            {teams.map((team) => {
              const lock = lockByTeam.get(team.id);
              const mine = Boolean(lock) && lock?.sessionId === session?.sessionId;
              return (
                <Link
                  key={team.id}
                  to={`/profesor/competencias/${view.competition.id}/cronometro?team=${team.id}`}
                  className="block"
                >
                  <Card className="transition hover:ring-brand-400">
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <h3 className="font-semibold text-slate-900">{team.name}</h3>
                        {team.schedule && (
                          <p className="text-sm font-medium text-brand-700">
                            {scheduleLabel(team.schedule)}
                            {team.schedule.status === 'RUNNING' && ' · corriendo'}
                            {team.schedule.status === 'FINISHED' && ' · finalizada'}
                          </p>
                        )}
                        <p className="text-xs text-slate-500">{team.members.length} integrantes</p>
                        {lock && !mine && <p className="mt-1 text-xs text-amber-700">Lo cronometra {personName(lock)}</p>}
                        {!lock && assignmentByTeam.get(team.id) && assignmentByTeam.get(team.id)!.sessionId !== session?.sessionId && (
                          <p className="mt-1 text-xs text-amber-700">Asignado a {personName(assignmentByTeam.get(team.id)!)}</p>
                        )}
                      </div>
                      {mine ? (
                        <Badge tone="sky">Lo cronometrás vos</Badge>
                      ) : lock ? (
                        <Badge tone="amber">Ocupado · ver en vivo</Badge>
                      ) : (
                        <Badge tone="green">Libre · cronometrar</Badge>
                      )}
                    </div>
                  </Card>
                </Link>
              );
            })}
          </>
        )}
      </main>
    </div>
  );
}
