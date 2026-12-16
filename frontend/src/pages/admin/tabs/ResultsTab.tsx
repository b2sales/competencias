import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import type { Competition, Registration, Team, TeamResult, IndividualResult, ResultStatus } from '@competencias/shared';
import { formatSwimTime, parseSwimTime } from '@competencias/shared';
import { api, errorMessage } from '../../../api';
import { Alert, Badge, Button, Card, Select, Spinner, Table, Td, Th, Input } from '../../../components/ui';
import { formatMeters, genderCategoryLabel, ordinal, resultStatusLabel } from '../../../format';

interface ResultsPayload {
  results: {
    individual: (IndividualResult & { swimmerName: string; eventName: string })[];
    team: (TeamResult & { teamName: string; eventName: string })[];
  };
}

interface Row {
  dni: string;
  name: string;
  time: string;
  status: ResultStatus;
}

export function ResultsTab({ competition }: { competition: Competition }) {
  const [registrations, setRegistrations] = useState<Registration[] | null>(null);
  const [results, setResults] = useState<ResultsPayload['results'] | null>(null);
  const [teams, setTeams] = useState<Team[] | null>(null);
  const [eventId, setEventId] = useState<string>('');
  const [rows, setRows] = useState<Record<string, Row[]>>({});
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const individualEvents = competition.events.filter((e) => e.kind === 'INDIVIDUAL');

  async function load() {
    try {
      const [regs, res, teamList] = await Promise.all([
        api.get<{ registrations: Registration[] }>(`/api/competitions/${competition.id}/registrations`),
        api.get<ResultsPayload>(`/api/competitions/${competition.id}/results`),
        api.get<{ teams: Team[] }>(`/api/competitions/${competition.id}/teams`),
      ]);
      setRegistrations(regs.registrations);
      setResults(res.results);
      setTeams(teamList.teams);
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [competition.id]);

  useEffect(() => {
    if (!registrations || !results) return;
    const next: Record<string, Row[]> = {};
    for (const event of individualEvents) {
      next[event.id] = registrations
        .filter((r) => r.selectedEventIds.includes(event.id))
        .map((r) => {
          const existing = results.individual.find((res) => res.eventId === event.id && res.dni === r.dni);
          return {
            dni: r.dni,
            name: `${r.lastName}, ${r.firstName}`,
            time: existing?.timeMs ? formatSwimTime(existing.timeMs) : '',
            status: existing?.status ?? 'OK',
          };
        })
        .sort((a, b) => a.name.localeCompare(b.name));
    }
    setRows(next);
    if (!eventId && individualEvents[0]) setEventId(individualEvents[0].id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [registrations, results]);

  function updateRow(dni: string, patch: Partial<Row>) {
    setRows((prev) => ({
      ...prev,
      [eventId]: prev[eventId].map((row) => (row.dni === dni ? { ...row, ...patch } : row)),
    }));
  }

  async function save() {
    setSaving(true);
    setError(null);
    setMessage(null);
    try {
      const payload = (rows[eventId] ?? [])
        .filter((row) => row.status !== 'OK' || row.time.trim() !== '')
        .map((row) => {
          const timeMs = row.status === 'OK' ? parseSwimTime(row.time) : null;
          if (row.status === 'OK' && timeMs === null) throw new Error(`Tiempo inválido para ${row.name}`);
          return { eventId, dni: row.dni, status: row.status, timeMs };
        });
      const data = await api.put<ResultsPayload>(`/api/competitions/${competition.id}/results`, { results: payload });
      setResults(data.results);
      setMessage(`Se guardaron ${payload.length} resultados`);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  if (!results || !registrations || !teams) {
    return error ? <Alert>{error}</Alert> : <Spinner />;
  }

  async function updateTeamPosition(teamId: string, raw: string) {
    setError(null);
    setMessage(null);
    const position = raw === '' ? null : Number(raw);
    try {
      const data = await api.put<ResultsPayload>(`/api/competitions/${competition.id}/teams/${teamId}/position`, { position });
      setResults(data.results);
      setMessage(position ? `Puesto guardado (${ordinal(position)})` : 'Puesto eliminado');
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  const currentRows = rows[eventId] ?? [];
  const eventResults = results.individual.filter((r) => r.eventId === eventId);

  return (
    <div className="space-y-6">
      {error && <Alert>{error}</Alert>}
      {message && <Alert tone="green">{message}</Alert>}

      {individualEvents.length > 0 && (
        <Card
          title="Pruebas individuales"
          actions={
            <div className="flex items-center gap-2">
              <Select value={eventId} onChange={(e) => setEventId(e.target.value)} className="w-64">
                {individualEvents.map((e) => (
                  <option key={e.id} value={e.id}>
                    {e.name}
                  </option>
                ))}
              </Select>
              <Button onClick={save} disabled={saving || currentRows.length === 0}>
                {saving ? 'Guardando…' : 'Guardar resultados'}
              </Button>
            </div>
          }
        >
          <p className="mb-3 text-sm text-slate-600">
            Cargá el tiempo de cada nadador. Los puestos se calculan por prueba, general y por categoría.
          </p>
          {currentRows.length === 0 ? (
            <p className="py-6 text-center text-sm text-slate-500">Nadie se anotó a esta prueba todavía.</p>
          ) : (
            <Table>
              <thead className="bg-slate-50">
                <tr>
                  <Th>Nadador</Th>
                  <Th>Tiempo</Th>
                  <Th>Estado</Th>
                  <Th>Puesto general</Th>
                  <Th>Puesto en categoría</Th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {currentRows.map((row) => {
                  const saved = eventResults.find((r) => r.dni === row.dni);
                  return (
                    <tr key={row.dni}>
                      <Td className="font-medium">{row.name}</Td>
                      <Td>
                        <Input
                          className="w-32 font-mono"
                          value={row.time}
                          disabled={row.status !== 'OK'}
                          placeholder="00.00"
                          onChange={(e) => updateRow(row.dni, { time: e.target.value })}
                        />
                      </Td>
                      <Td>
                        <Select value={row.status} onChange={(e) => updateRow(row.dni, { status: e.target.value as ResultStatus })} className="w-44">
                          <option value="OK">OK</option>
                          <option value="DNS">No largó (DNS)</option>
                          <option value="DSQ">Descalificado (DSQ)</option>
                        </Select>
                      </Td>
                      <Td>{ordinal(saved?.overallPosition)}</Td>
                      <Td>
                        {saved?.positionInCategory ? (
                          <Badge tone="sky">{ordinal(saved.positionInCategory)}</Badge>
                        ) : (
                          '—'
                        )}
                      </Td>
                    </tr>
                  );
                })}
              </tbody>
            </Table>
          )}
        </Card>
      )}

      <Card title="Postas: pasadas y resultados">
        {teams.length === 0 ? (
          <p className="py-6 text-center text-sm text-slate-500">Primero armá los equipos en la pestaña Equipos.</p>
        ) : (
          <Table>
            <thead className="bg-slate-50">
              <tr>
                <Th>Equipo</Th>
                <Th>Prueba</Th>
                <Th>Pasadas</Th>
                <Th>Metros</Th>
                <Th>Tiempo</Th>
                <Th>Estado</Th>
                <Th>Puesto</Th>
                <Th>Categoría</Th>
                <Th>Cronometró</Th>
                <Th className="text-right">Cronometraje</Th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {teams.map((team) => {
                const result = results.team.find((r) => r.teamId === team.id);
                const eventName = competition.type === 'POSTA_AMERICANA' ? 'Posta americana' : competition.events.find((e) => e.id === team.eventId)?.name ?? team.eventId;
                return (
                  <tr key={team.id}>
                    <Td className="font-semibold">{team.name}</Td>
                    <Td>{eventName}</Td>
                    <Td>{result ? result.legs.length : 0}</Td>
                    <Td>{formatMeters(result?.distanceMeters)}</Td>
                    <Td className="font-mono">{formatSwimTime(result?.timeMs)}</Td>
                    <Td>{result ? resultStatusLabel(result.status) : 'Sin cargar'}</Td>
                    <Td>
                      <Select
                        aria-label={`Puesto de ${team.name}`}
                        className="w-24"
                        value={result?.manualPosition != null ? String(result.manualPosition) : ''}
                        onChange={(e) => void updateTeamPosition(team.id, e.target.value)}
                      >
                        <option value="">Auto ({ordinal(result?.positionInCategory)})</option>
                        {Array.from({ length: 20 }, (_, i) => i + 1).map((n) => (
                          <option key={n} value={n}>
                            {ordinal(n)}
                          </option>
                        ))}
                      </Select>
                    </Td>
                    <Td>
                      <span className="text-xs">{genderCategoryLabel(team.genderCategory)} · {team.ageCategoryName ?? 'Sin categoría'}</span>
                    </Td>
                    <Td className="whitespace-normal text-xs">
                      {result?.timekeepers && result.timekeepers.length > 0
                        ? result.timekeepers.map((t) => `${t.firstName} ${t.lastName}`.trim()).join(', ')
                        : '—'}
                    </Td>
                    <Td className="text-right">
                      <Link to={`/admin/competencias/${competition.id}/cronometro?team=${team.id}`}>
                        <Button variant="secondary" size="sm">
                          {result ? 'Ver / corregir' : 'Cronometrar'}
                        </Button>
                      </Link>
                    </Td>
                  </tr>
                );
              })}
            </tbody>
          </Table>
        )}
      </Card>
    </div>
  );
}
