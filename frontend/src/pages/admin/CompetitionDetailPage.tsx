import { useCallback, useEffect, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { todayART, type Competition, type CompetitionStatus } from '@competencias/shared';
import { api, errorMessage } from '../../api';
import { Alert, Badge, Button, PageTitle, Select, Spinner } from '../../components/ui';
import { formatDate, statusLabel, typeLabel } from '../../format';
import { PosterTab } from './tabs/PosterTab';
import { RegistrationsTab } from './tabs/RegistrationsTab';
import { TeamsTab } from './tabs/TeamsTab';
import { ResultsTab } from './tabs/ResultsTab';
import { TimekeepersTab } from './tabs/TimekeepersTab';
import { StatsTab } from './tabs/StatsTab';

const TABS = [
  { key: 'afiche', label: 'Afiche y QR' },
  { key: 'inscriptos', label: 'Inscriptos' },
  { key: 'equipos', label: 'Equipos' },
  { key: 'resultados', label: 'Resultados y tiempos' },
  { key: 'cronometristas', label: 'Cronometristas' },
  { key: 'estadisticas', label: 'Estadísticas' },
] as const;

type TabKey = (typeof TABS)[number]['key'];

export function CompetitionDetailPage() {
  const { id = '' } = useParams();
  const [searchParams, setSearchParams] = useSearchParams();
  const tab = (searchParams.get('tab') as TabKey) || 'afiche';
  const [competition, setCompetition] = useState<Competition | null>(null);
  const [counts, setCounts] = useState<{
    registrations: number;
    teams: number;
    unassigned: number;
    incompleteTeams?: number;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const data = await api.get<{
        competition: Competition;
        counts: { registrations: number; teams: number; unassigned: number; incompleteTeams?: number };
      }>(`/api/competitions/${id}`);
      setCompetition(data.competition);
      setCounts(data.counts);
    } catch (err) {
      setError(errorMessage(err));
    }
  }, [id]);

  useEffect(() => {
    load();
  }, [load]);

  async function changeStatus(next: CompetitionStatus) {
    if (!competition || next === competition.status) return;
    try {
      const { id: _id, createdAt: _c, updatedAt: _u, ...rest } = competition;
      const data = await api.put<{ competition: Competition }>(`/api/competitions/${competition.id}`, {
        ...rest,
        status: next,
      });
      setCompetition(data.competition);
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  if (error) return <Alert>{error}</Alert>;
  if (!competition) return <Spinner />;

  const deadlinePassed = competition.status === 'OPEN' && competition.registrationDeadline < todayART();

  return (
    <>
      <PageTitle
        title={competition.name}
        subtitle={
          <span className="flex flex-wrap items-center gap-2">
            <span>{formatDate(competition.date)}</span>·<span>{competition.location}</span>·<span>{typeLabel(competition.type)}</span>
            <Badge tone={competition.status === 'OPEN' ? 'green' : competition.status === 'CLOSED' ? 'amber' : 'slate'}>
              {statusLabel(competition.status)}
            </Badge>
            {deadlinePassed && <Badge tone="rose">Plazo vencido</Badge>}
            {counts && (
              <span className="text-xs text-slate-500">
                {counts.registrations} anotados · {counts.teams} equipos · {counts.unassigned} sin equipo
              </span>
            )}
          </span>
        }
        actions={
          <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
            <Select
              aria-label="Estado de la competencia"
              className="w-full sm:w-44"
              value={competition.status}
              onChange={(e) => void changeStatus(e.target.value as CompetitionStatus)}
            >
              <option value="OPEN">Inscripción abierta</option>
              <option value="CLOSED">Inscripción cerrada</option>
              <option value="FINISHED">Finalizada</option>
            </Select>
            <div className="grid grid-cols-2 gap-2 sm:flex">
              <Link to={`/admin/competencias/${id}/editar`} className="block">
                <Button variant="secondary" className="w-full">
                  Editar
                </Button>
              </Link>
              <Link to={`/admin/competencias/${id}/cronometro`} className="block">
                <Button className="w-full">Cronómetro</Button>
              </Link>
            </div>
          </div>
        }
      />

      {(counts?.incompleteTeams ?? 0) > 0 && (
        <div className="mb-4">
          <Alert tone="amber">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span>
                Hay{' '}
                <strong>
                  {counts?.incompleteTeams}{' '}
                  {counts?.incompleteTeams === 1 ? 'equipo incompleto' : 'equipos incompletos'}
                </strong>{' '}
                (un participante se dio de baja). Revisalos para completar los lugares.
              </span>
              {tab !== 'equipos' && (
                <Button size="sm" variant="secondary" onClick={() => setSearchParams({ tab: 'equipos' })}>
                  Ver equipos
                </Button>
              )}
            </div>
          </Alert>
        </div>
      )}

      <nav className="no-print -mx-3 mb-5 flex flex-nowrap gap-1 overflow-x-auto border-b border-slate-200 px-3 sm:mx-0 sm:mb-6 sm:px-0">
        {TABS.map((item) => (
          <button
            key={item.key}
            type="button"
            onClick={() => setSearchParams({ tab: item.key })}
            className={`-mb-px shrink-0 whitespace-nowrap border-b-2 px-3.5 py-2 text-sm font-medium sm:px-4 ${
              tab === item.key ? 'border-brand-600 text-brand-700' : 'border-transparent text-slate-500 hover:text-slate-800'
            }`}
          >
            {item.label}
          </button>
        ))}
      </nav>

      {tab === 'afiche' && <PosterTab competition={competition} onSaved={setCompetition} />}
      {tab === 'inscriptos' && <RegistrationsTab competition={competition} onChanged={load} />}
      {tab === 'equipos' && <TeamsTab competition={competition} onChanged={load} />}
      {tab === 'resultados' && <ResultsTab competition={competition} />}
      {tab === 'cronometristas' && <TimekeepersTab competition={competition} onSaved={setCompetition} />}
      {tab === 'estadisticas' && <StatsTab competitionId={competition.id} />}
    </>
  );
}
