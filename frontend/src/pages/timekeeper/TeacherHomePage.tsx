import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api, errorMessage } from '../../api';
import { Alert, Badge, Button, Card, Spinner } from '../../components/ui';
import { clearTeacherSession, getTeacherSession } from '../../session';
import { formatDate, typeLabel } from '../../format';
import { personName, type TeamLockInfo, type ViewPayload } from './types';

const LOCKS_REFRESH_MS = 10_000;

export function TeacherHomePage() {
  const navigate = useNavigate();
  const session = getTeacherSession();
  const competitionId = session?.competitionId ?? '';
  const [view, setView] = useState<ViewPayload | null>(null);
  const [locks, setLocks] = useState<TeamLockInfo[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!competitionId) return;
    api
      .get<ViewPayload>(`/api/timekeeper/competitions/${competitionId}`)
      .then((data) => {
        setView(data);
        setLocks(data.locks);
      })
      .catch((err) => setError(errorMessage(err)));
  }, [competitionId]);

  // Muestra qué equipos ya tienen cronometrista y se actualiza solo.
  useEffect(() => {
    if (!competitionId) return;
    const timer = setInterval(() => {
      api
        .get<{ locks: TeamLockInfo[] }>(`/api/timekeeper/competitions/${competitionId}/locks`)
        .then((data) => setLocks(data.locks))
        .catch(() => undefined);
    }, LOCKS_REFRESH_MS);
    return () => clearInterval(timer);
  }, [competitionId]);

  function logout() {
    clearTeacherSession();
    navigate('/profesor/ingresar', { replace: true });
  }

  const lockByTeam = new Map(locks.map((l) => [l.teamId, l]));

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
              <p className="mt-1 text-xs text-slate-500">{typeLabel(view.competition.type)}</p>
            </Card>

            <h2 className="text-base font-semibold text-slate-900">Elegí el equipo que vas a cronometrar</h2>
            {view.teams.length === 0 && <Alert tone="amber">Todavía no hay equipos armados para esta competencia.</Alert>}

            {view.teams.map((team) => {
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
                        <p className="text-xs text-slate-500">{team.members.length} integrantes</p>
                        {lock && !mine && <p className="mt-1 text-xs text-amber-700">Lo cronometra {personName(lock)}</p>}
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
