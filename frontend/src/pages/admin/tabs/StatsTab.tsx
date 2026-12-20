import { useEffect, useMemo, useState } from 'react';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import type { IndividualResult, TeamResult } from '@competencias/shared';
import { formatSwimTime, legTimeSummary } from '@competencias/shared';
import { api, errorMessage } from '../../../api';
import { Alert, Badge, Card, Spinner, StatCard, Table, Td, Th } from '../../../components/ui';
import { formatMeters, genderCategoryLabel, ordinal, resultStatusLabel } from '../../../format';
import { CompetitionLegsPanel } from '../../../components/CompetitionLegsPanel';

interface CompetitionStats {
  results: {
    individual: (IndividualResult & { swimmerName: string; eventName: string })[];
    team: (TeamResult & { teamName: string; eventName: string; members: { dni?: string; firstName: string; lastName: string }[] })[];
  };
  registrationsTotal: number;
  registrationsByCategory: Record<string, number>;
  comparisons: { swimmerName: string; eventName: string; estimatedMs: number | null; realMs: number | null; diffMs: number | null }[];
}

export function StatsTab({ competitionId }: { competitionId: string }) {
  const [stats, setStats] = useState<CompetitionStats | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setStats(null);
    setError(null);
    api
      .get<CompetitionStats>(`/api/stats/competitions/${competitionId}`)
      .then(setStats)
      .catch((err) => setError(errorMessage(err)));
  }, [competitionId]);

  const chartData = useMemo(
    () => Object.entries(stats?.registrationsByCategory ?? {}).map(([name, count]) => ({ name, count })),
    [stats],
  );

  const individualPodiums = useMemo(() => groupPodiums(stats?.results.individual ?? [], (r) => `${r.eventName} · ${categoryName(r.categorySnapshot)}`), [stats]);
  const teamPodiums = useMemo(() => groupPodiums(stats?.results.team ?? [], (r) => `Posta · ${categoryName(r.categorySnapshot)} · ${genderCategoryLabel(r.categorySnapshot?.genderCategory ?? 'UNICA')}`), [stats]);

  if (error) return <Alert>{error}</Alert>;
  if (!stats) return <Spinner />;

  return (
    <div className="space-y-6">
      <CompetitionLegsPanel path={`/api/stats/competitions/${competitionId}/legs`} />
      <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
        <StatCard label="Inscriptos" value={stats.registrationsTotal} />
        <StatCard label="Categorías con inscriptos" value={chartData.length} />
        <StatCard label="Resultados individuales" value={stats.results.individual.length} />
        <StatCard label="Postas cargadas" value={stats.results.team.length} />
      </div>

      <Card title="Inscriptos por categoría">
        {chartData.length === 0 ? (
          <p className="py-6 text-center text-sm text-slate-500">Sin inscriptos todavía.</p>
        ) : (
          <div className="h-72">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={chartData}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} />
                <XAxis dataKey="name" tick={{ fontSize: 12 }} interval={0} angle={-20} textAnchor="end" height={70} />
                <YAxis allowDecimals={false} />
                <Tooltip />
                <Bar dataKey="count" name="Inscriptos" fill="#0284c7" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        )}
      </Card>

      <div className="grid gap-6 xl:grid-cols-2">
        <Card title="Podios individuales por categoría">
          {Object.keys(individualPodiums).length === 0 && <p className="text-sm text-slate-500">Todavía no hay resultados individuales.</p>}
          <div className="space-y-4">
            {Object.entries(individualPodiums).map(([group, rows]) => (
              <div key={group}>
                <p className="mb-1 text-sm font-semibold text-slate-700">{group}</p>
                <ol className="space-y-1 text-sm">
                  {rows.map((r) => (
                    <li key={`${r.swimmerName}-${r.eventName}`} className="flex justify-between">
                      <span>
                        {ordinal(r.positionInCategory)} {r.swimmerName}
                      </span>
                      <span className="font-mono">{formatSwimTime(r.timeMs)}</span>
                    </li>
                  ))}
                </ol>
              </div>
            ))}
          </div>
        </Card>

        <Card title="Podios de postas por categoría y rama">
          {Object.keys(teamPodiums).length === 0 && <p className="text-sm text-slate-500">Todavía no hay postas cargadas.</p>}
          <div className="space-y-4">
            {Object.entries(teamPodiums).map(([group, rows]) => (
              <div key={group}>
                <p className="mb-1 text-sm font-semibold text-slate-700">{group}</p>
                <ol className="space-y-1 text-sm">
                  {rows.map((r) => (
                    <li key={r.teamId} className="flex justify-between gap-3">
                      <span>
                        {ordinal(r.positionInCategory)} {r.teamName}
                      </span>
                      <span className="font-mono">
                        {r.distanceMeters} m · {formatSwimTime(r.timeMs)}
                      </span>
                    </li>
                  ))}
                </ol>
              </div>
            ))}
          </div>
        </Card>
      </div>

      <Card title="50 metros libre: estimado vs. tiempo real">
        {stats.comparisons.length === 0 ? (
          <p className="py-6 text-center text-sm text-slate-500">Cargá tiempos de 50m libre para ver la comparación.</p>
        ) : (
          <Table>
            <thead className="bg-slate-50">
              <tr>
                <Th>Nadador</Th>
                <Th>Prueba</Th>
                <Th>Estimado (inscripción)</Th>
                <Th>Real</Th>
                <Th>Diferencia</Th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {stats.comparisons.map((c) => (
                <tr key={`${c.swimmerName}-${c.eventName}`}>
                  <Td className="font-medium">{c.swimmerName}</Td>
                  <Td>{c.eventName}</Td>
                  <Td className="font-mono">{formatSwimTime(c.estimatedMs)}</Td>
                  <Td className="font-mono">{formatSwimTime(c.realMs)}</Td>
                  <Td className={`font-mono ${c.diffMs !== null && c.diffMs < 0 ? 'text-emerald-700' : 'text-rose-700'}`}>
                    {c.diffMs === null ? '—' : `${c.diffMs > 0 ? '+' : ''}${formatSwimTime(Math.abs(c.diffMs))}${c.diffMs < 0 ? ' (mejoró)' : ''}`}
                  </Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>

      {stats.results.team.length > 0 && (
        <Card title="Detalle de pasadas por equipo">
          <div className="space-y-6">
            {stats.results.team.map((team) => {
              const nameByDni = new Map(
                (team.members ?? []).filter((m) => m.dni).map((m) => [m.dni!, `${m.firstName} ${m.lastName}`]),
              );
              const bySwimmer = new Map<string, number[]>();
              for (const leg of team.legs ?? []) {
                const list = bySwimmer.get(leg.swimmerDni) ?? [];
                list.push(leg.timeMs);
                bySwimmer.set(leg.swimmerDni, list);
              }
              return (
                <div key={`${team.eventId}-${team.teamId}`} className="rounded-xl border border-slate-200 p-4">
                  <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h3 className="text-base font-semibold text-slate-900">{team.teamName}</h3>
                      <p className="text-xs text-slate-500">
                        {categoryName(team.categorySnapshot)} · {genderCategoryLabel(team.categorySnapshot?.genderCategory ?? 'UNICA')}
                        {team.extraMeters > 0 ? ` · incluye ${team.extraMeters} m parciales al cierre` : ''}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      {(team.manualPosition ?? team.positionInCategory) != null && (
                        <Badge tone="amber">{ordinal(team.manualPosition ?? team.positionInCategory)}</Badge>
                      )}
                      <Badge tone="sky">{formatMeters(team.distanceMeters)}</Badge>
                      <Badge tone={team.status === 'OK' ? 'green' : 'rose'}>{resultStatusLabel(team.status)}</Badge>
                    </div>
                  </div>

                  {bySwimmer.size > 0 && (
                    <div className="mb-4">
                      <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-slate-500">Resumen por nadador</p>
                      <Table>
                        <thead className="bg-slate-50">
                          <tr>
                            <Th>Nadador</Th>
                            <Th>Pasadas</Th>
                            <Th>Mejor</Th>
                            <Th>Promedio</Th>
                            <Th>Más lenta</Th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {[...bySwimmer.entries()].map(([dni, times]) => {
                            const summary = legTimeSummary(times);
                            return (
                              <tr key={dni}>
                                <Td className="font-medium">{nameByDni.get(dni) ?? dni}</Td>
                                <Td>{times.length}</Td>
                                <Td className="font-mono">{formatSwimTime(summary?.best ?? null)}</Td>
                                <Td className="font-mono">{formatSwimTime(summary?.average ?? null)}</Td>
                                <Td className="font-mono">{formatSwimTime(summary?.worst ?? null)}</Td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </Table>
                    </div>
                  )}

                  {(team.legs ?? []).length > 0 && (
                    <details>
                      <summary className="cursor-pointer text-sm font-medium text-brand-700 hover:underline">
                        Ver todas las pasadas ({team.legs.length})
                      </summary>
                      <div className="mt-2">
                        <Table>
                          <thead className="bg-slate-50">
                            <tr>
                              <Th>#</Th>
                              <Th>Vuelta</Th>
                              <Th>Nadador</Th>
                              <Th>Metros</Th>
                              <Th>Tiempo</Th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {team.legs.map((leg) => (
                              <tr key={leg.legNumber}>
                                <Td>{leg.legNumber}</Td>
                                <Td>{leg.roundNumber}</Td>
                                <Td>{nameByDni.get(leg.swimmerDni) ?? leg.swimmerDni}</Td>
                                <Td>{leg.distanceMeters} m</Td>
                                <Td className="font-mono">{formatSwimTime(leg.timeMs)}</Td>
                              </tr>
                            ))}
                          </tbody>
                        </Table>
                      </div>
                    </details>
                  )}
                </div>
              );
            })}
          </div>
        </Card>
      )}
    </div>
  );
}

function categoryName(snapshot: { ageCategoryName?: string | null } | null | undefined): string {
  return snapshot?.ageCategoryName ?? 'Sin categoría';
}

/** Agrupa resultados por grupo y devuelve los 3 primeros de cada grupo (por puesto en la categoría). */
function groupPodiums<T extends { positionInCategory: number | null }>(rows: T[], keyOf: (row: T) => string): Record<string, T[]> {
  const groups: Record<string, T[]> = {};
  for (const row of rows) {
    if (!row.positionInCategory) continue;
    const key = keyOf(row);
    (groups[key] ??= []).push(row);
  }
  for (const key of Object.keys(groups)) {
    groups[key] = groups[key].sort((a, b) => (a.positionInCategory ?? 99) - (b.positionInCategory ?? 99)).slice(0, 3);
  }
  return groups;
}
