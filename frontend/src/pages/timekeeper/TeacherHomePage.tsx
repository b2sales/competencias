import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import type { Competition } from '@competencias/shared';
import { api, errorMessage } from '../../api';
import { Alert, Badge, Button, Card, Spinner } from '../../components/ui';
import { clearTeacherSession, getTeacherSession } from '../../session';
import { formatDate, typeLabel } from '../../format';

type TeacherCompetition = Omit<Competition, 'timekeeperIds'>;

export function TeacherHomePage() {
  const navigate = useNavigate();
  const session = getTeacherSession();
  const [competitions, setCompetitions] = useState<TeacherCompetition[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api
      .get<{ competitions: TeacherCompetition[] }>('/api/timekeeper/competitions')
      .then((data) => setCompetitions(data.competitions))
      .catch((err) => setError(errorMessage(err)));
  }, []);

  function logout() {
    clearTeacherSession();
    navigate('/profesor/ingresar', { replace: true });
  }

  return (
    <div className="min-h-screen bg-slate-50">
      <header className="flex items-center justify-between bg-white px-4 py-3 shadow-sm">
        <div className="flex items-center gap-3">
          <img src="/logo.jpg" alt="Piletas Pacífico" className="h-10 w-10 object-contain" />
          <div>
            <p className="text-xs uppercase tracking-wide text-brand-700">Piletas Pacífico</p>
            <p className="font-semibold text-navy">{session ? `Hola, ${session.firstName}` : 'Cronometraje'}</p>
          </div>
        </div>
        <Button variant="ghost" size="sm" onClick={logout}>
          Salir
        </Button>
      </header>

      <main className="mx-auto max-w-xl space-y-4 p-4">
        <h1 className="text-xl font-bold text-slate-900">Tus competencias</h1>

        {error && <Alert>{error}</Alert>}
        {!competitions && !error && <Spinner />}

        {competitions && competitions.length === 0 && (
          <Card>
            <p className="text-sm text-slate-600">
              No tenés competencias asignadas para hoy. Si esperabas ver una, avisale al organizador.
            </p>
          </Card>
        )}

        {competitions?.map((c) => (
          <Link key={c.id} to={`/profesor/competencias/${c.id}/cronometro`} className="block">
            <Card className="transition hover:ring-brand-400">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h2 className="text-lg font-semibold text-slate-900">{c.name}</h2>
                  <p className="text-sm text-slate-500">
                    {formatDate(c.date)} · {c.location}
                  </p>
                  <p className="mt-1 text-xs text-slate-500">{typeLabel(c.type)}</p>
                </div>
                <Badge tone="sky">Cronometrar</Badge>
              </div>
            </Card>
          </Link>
        ))}
      </main>
    </div>
  );
}
