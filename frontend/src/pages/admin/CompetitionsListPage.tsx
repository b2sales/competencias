import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { todayART, type Competition } from '@competencias/shared';
import { api, errorMessage } from '../../api';
import { Alert, Badge, Button, Card, PageTitle, Select, Spinner, Table, Td, Th } from '../../components/ui';
import { formatDate, statusLabel, typeLabel } from '../../format';

interface CompetitionWithCounts extends Competition {
  counts?: { registrations: number; teams: number; unassigned: number; incompleteTeams?: number };
}

export function CompetitionsListPage() {
  const navigate = useNavigate();
  const [competitions, setCompetitions] = useState<CompetitionWithCounts[] | null>(null);
  /** Por defecto: abiertas y cerradas (sin finalizadas). */
  const [status, setStatus] = useState<string>('active');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function load() {
    try {
      const data = await api.get<{ competitions: CompetitionWithCounts[] }>('/api/competitions');
      setCompetitions(data.competitions);
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  useEffect(() => {
    load();
  }, []);

  const visible = useMemo(
    () =>
      (competitions ?? []).filter((c) => {
        if (status === 'active') return c.status === 'OPEN' || c.status === 'CLOSED';
        if (!status) return true;
        return c.status === status;
      }),
    [competitions, status],
  );

  async function duplicate(competition: Competition) {
    setBusy(true);
    setError(null);
    try {
      const copy = {
        ...competition,
        name: `${competition.name} (copia)`,
        status: 'OPEN',
      } as Partial<Competition>;
      delete copy.id;
      delete copy.timekeeperCode;
      delete copy.createdAt;
      delete copy.updatedAt;
      const created = await api.post<{ competition: Competition }>('/api/competitions', copy);
      navigate(`/admin/competencias/${created.competition.id}/editar`);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function remove(competition: Competition) {
    const confirmed = window.confirm(
      `¿Eliminar "${competition.name}"? Se borran inscriptos, equipos y resultados. Esta acción no se puede deshacer.`,
    );
    if (!confirmed) return;
    setBusy(true);
    try {
      await api.del(`/api/competitions/${competition.id}`);
      await load();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <PageTitle
        title="Competencias"
        subtitle="Alta, edición, duplicación y baja de competencias"
        actions={
          <div className="flex items-center gap-3">
            <Select value={status} onChange={(e) => setStatus(e.target.value)} className="w-48">
              <option value="active">Abiertas y cerradas</option>
              <option value="OPEN">Inscripción abierta</option>
              <option value="CLOSED">Cerrada</option>
              <option value="FINISHED">Finalizada</option>
              <option value="">Todos los estados</option>
            </Select>
            <Link to="/admin/competencias/nueva">
              <Button>Nueva competencia</Button>
            </Link>
          </div>
        }
      />

      {error && <Alert>{error}</Alert>}

      <Card>
        {!competitions ? (
          <Spinner />
        ) : visible.length === 0 ? (
          <p className="py-8 text-center text-sm text-slate-500">
            {!competitions.length
              ? 'No hay competencias todavía. Creá la primera.'
              : 'Ninguna competencia coincide con el filtro. Probá con “Todos los estados”.'}
          </p>
        ) : (
          <>
            <div className="space-y-3 md:hidden">
              {visible.map((competition) => (
                <div key={competition.id} className="rounded-xl border border-slate-200 p-3.5">
                  <div className="flex items-start justify-between gap-2">
                    <Link className="font-semibold text-brand-700 hover:underline" to={`/admin/competencias/${competition.id}`}>
                      {competition.name}
                    </Link>
                    <Badge tone={competition.status === 'OPEN' ? 'green' : competition.status === 'CLOSED' ? 'amber' : 'slate'}>
                      {statusLabel(competition.status)}
                    </Badge>
                  </div>
                  <p className="mt-1 text-xs text-slate-500">
                    {formatDate(competition.date)} · {typeLabel(competition.type, competition.external)}
                  </p>
                  {competition.counts && (
                    <div className="mt-2 flex flex-wrap gap-1.5 text-xs">
                      <Badge tone="slate">{competition.counts.registrations} anotados</Badge>
                      <Badge tone="sky">{competition.counts.teams} equipos</Badge>
                      <Badge tone={competition.counts.unassigned > 0 ? 'amber' : 'green'}>
                        {competition.counts.unassigned} sin equipo
                      </Badge>
                      {(competition.counts.incompleteTeams ?? 0) > 0 && (
                        <Badge tone="rose">
                          {competition.counts.incompleteTeams}{' '}
                          {competition.counts.incompleteTeams === 1 ? 'equipo incompleto' : 'equipos incompletos'}
                        </Badge>
                      )}
                    </div>
                  )}
                  {competition.status === 'OPEN' && competition.registrationDeadline < todayART() && (
                    <div className="mt-1.5">
                      <Badge tone="rose">Plazo vencido</Badge>
                    </div>
                  )}
                  <div className="mt-3 flex flex-wrap gap-2 border-t border-slate-100 pt-2.5">
                    <Link to={`/admin/competencias/${competition.id}`}>
                      <Button size="sm">Abrir</Button>
                    </Link>
                    <Link to={`/admin/competencias/${competition.id}/editar`}>
                      <Button variant="secondary" size="sm">
                        Editar
                      </Button>
                    </Link>
                    <Button variant="ghost" size="sm" disabled={busy} onClick={() => duplicate(competition)}>
                      Duplicar
                    </Button>
                    <Button variant="ghost" size="sm" disabled={busy} onClick={() => remove(competition)} className="text-rose-700">
                      Eliminar
                    </Button>
                  </div>
                </div>
              ))}
            </div>

            <div className="hidden md:block">
              <Table>
                <thead className="bg-slate-50">
                  <tr>
                    <Th>Competencia</Th>
                    <Th>Fecha</Th>
                    <Th>Modalidad</Th>
                    <Th>Anotados</Th>
                    <Th>Equipos</Th>
                    <Th>Sin equipo</Th>
                    <Th>Estado</Th>
                    <Th className="text-right">Acciones</Th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {visible.map((competition) => (
                    <tr key={competition.id} className="hover:bg-slate-50">
                      <Td className="font-medium">
                        <Link className="text-brand-700 hover:underline" to={`/admin/competencias/${competition.id}`}>
                          {competition.name}
                        </Link>
                      </Td>
                      <Td>{formatDate(competition.date)}</Td>
                      <Td>{typeLabel(competition.type, competition.external)}</Td>
                      <Td className="font-medium">{competition.counts?.registrations ?? 0}</Td>
                      <Td className="font-medium">{competition.counts?.teams ?? 0}</Td>
                      <Td>
                        <Badge tone={(competition.counts?.unassigned ?? 0) > 0 ? 'amber' : 'green'}>
                          {competition.counts?.unassigned ?? 0}
                        </Badge>
                      </Td>
                      <Td>
                        <div className="flex flex-wrap gap-1">
                          <Badge tone={competition.status === 'OPEN' ? 'green' : competition.status === 'CLOSED' ? 'amber' : 'slate'}>
                            {statusLabel(competition.status)}
                          </Badge>
                          {competition.status === 'OPEN' && competition.registrationDeadline < todayART() && (
                            <Badge tone="rose">Plazo vencido</Badge>
                          )}
                          {(competition.counts?.incompleteTeams ?? 0) > 0 && (
                            <Badge tone="rose">
                              {competition.counts?.incompleteTeams}{' '}
                              {competition.counts?.incompleteTeams === 1 ? 'equipo incompleto' : 'equipos incompletos'}
                            </Badge>
                          )}
                        </div>
                      </Td>
                      <Td className="text-right">
                        <div className="flex justify-end gap-1">
                          <Link to={`/admin/competencias/${competition.id}`}>
                            <Button variant="ghost" size="sm">Abrir</Button>
                          </Link>
                          <Link to={`/admin/competencias/${competition.id}/editar`}>
                            <Button variant="ghost" size="sm">Editar</Button>
                          </Link>
                          <Button variant="ghost" size="sm" disabled={busy} onClick={() => duplicate(competition)}>
                            Duplicar
                          </Button>
                          <Button variant="ghost" size="sm" disabled={busy} onClick={() => remove(competition)} className="text-rose-700">
                            Eliminar
                          </Button>
                        </div>
                      </Td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            </div>
          </>
        )}
      </Card>
    </>
  );
}
