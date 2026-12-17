import { useMemo, useState, type ReactNode } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Scatter,
  ScatterChart,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  MIN_PASSES_FOR_AVERAGE_RANKING,
  formatSwimTime,
  type RankingMetric,
  type StatsBest,
  type StatsDistanceSummary,
  type SwimmerRanking,
  type SwimmerStats,
} from '@competencias/shared';
import { Badge, Card, Select, StatCard, Table, Td, Th } from './ui';
import { formatDate } from '../format';

/**
 * Panel de estadísticas de un nadador: mejores tiempos, evolución, constancia, mejora, ranking y postas,
 * siempre con la edad que tenía en cada competencia. Lo usan el organizador y el panel del competidor.
 */

const ageLabel = (age: number | null) => (age === null ? '—' : `${age} años`);
const seconds = (ms: number) => Math.round(ms / 10) / 100;
const dateMs = (iso: string) => Date.parse(`${iso}T12:00:00Z`);

/** Diferencia con signo: positivo = mejoró (tardó menos). */
function Improvement({ ms }: { ms: number | null }) {
  if (ms === null) return <span className="text-slate-400">—</span>;
  if (Math.abs(ms) < 5) return <span className="text-slate-600">Sin cambios</span>;
  const better = ms > 0;
  return (
    <span className={`font-semibold tabular-nums ${better ? 'text-emerald-700' : 'text-amber-700'}`}>
      {better ? '▼ ' : '▲ '}
      {formatSwimTime(Math.abs(ms))} {better ? 'más rápido' : 'más lento'}
    </span>
  );
}

function Empty({ children }: { children: ReactNode }) {
  return <p className="text-sm text-slate-500">{children}</p>;
}

function RankingLine({ title, metric, note }: { title: string; metric: RankingMetric; note?: string }) {
  if (!metric.overall) {
    return (
      <div className="rounded-xl bg-slate-50 p-3">
        <p className="text-xs font-medium uppercase tracking-wide text-slate-500">{title}</p>
        <p className="mt-1 text-sm text-slate-500">{note ?? 'Todavía no hay datos suficientes.'}</p>
      </div>
    );
  }
  return (
    <div className="rounded-xl bg-slate-50 p-3">
      <p className="text-xs font-medium uppercase tracking-wide text-slate-500">{title}</p>
      <p className="mt-1 text-2xl font-bold text-slate-900">
        {metric.overall.position}°<span className="text-sm font-medium text-slate-500"> de {metric.overall.total}</span>
      </p>
      {metric.overall.beatsPercent !== null && (
        <p className="text-xs text-slate-600">Supera al {metric.overall.beatsPercent}% de los nadadores</p>
      )}
      {metric.group && (
        <p className="mt-1 text-xs text-slate-600">
          En su grupo de edad: {metric.group.position}° de {metric.group.total}
          {metric.groupAverageMs !== null && ` · promedio del grupo ${formatSwimTime(metric.groupAverageMs)}`}
        </p>
      )}
    </div>
  );
}

export function SwimmerStatsPanel({ stats, ranking }: { stats: SwimmerStats; ranking: SwimmerRanking | null }) {
  const distances = stats.distances;
  const [distance, setDistance] = useState<number | null>(null);
  const [eventId, setEventId] = useState('');

  const selected: StatsDistanceSummary | undefined =
    distances.find((d) => d.distanceMeters === distance) ?? distances.find((d) => d.distanceMeters === 50) ?? distances[0];
  const selectedDistance = selected?.distanceMeters ?? 0;

  const evolution = useMemo(
    () =>
      stats.evolution
        .filter((p) => p.distanceMeters === selectedDistance)
        .map((p) => ({
          label: `${formatDate(p.competitionDate)}${p.age !== null ? ` · ${p.age}a` : ''}`,
          competencia: p.competitionName,
          edad: p.age,
          pasadas: p.passes,
          Promedio: seconds(p.averageMs),
          Mejor: seconds(p.bestMs),
          Peor: seconds(p.worstMs),
        })),
    [stats, selectedDistance],
  );

  const scatter = useMemo(
    () =>
      stats.legPoints
        .filter((p) => p.distanceMeters === selectedDistance)
        .map((p) => ({
          x: dateMs(p.competitionDate),
          y: seconds(p.timeMs),
          competencia: p.competitionName,
          edad: p.age,
          equipo: p.teamName,
        })),
    [stats, selectedDistance],
  );

  const byAge = useMemo(
    () =>
      stats.byAge
        .filter((r) => r.distanceMeters === selectedDistance)
        .map((r) => ({ edad: `${r.age} años`, pasadas: r.passes, Promedio: seconds(r.averageMs), Mejor: seconds(r.bestMs) })),
    [stats, selectedDistance],
  );

  const events = useMemo(() => {
    const map = new Map<string, string>();
    for (const p of stats.individualPoints) map.set(p.eventId, p.eventName);
    return [...map];
  }, [stats]);
  const chartEvent = eventId || events[0]?.[0] || '';
  const eventSeries = useMemo(
    () =>
      stats.individualPoints
        .filter((p) => p.eventId === chartEvent)
        .map((p) => ({
          label: `${formatDate(p.competitionDate)}${p.age !== null ? ` · ${p.age}a` : ''}`,
          competencia: p.competitionName,
          edad: p.age,
          Tiempo: seconds(p.timeMs),
        })),
    [stats, chartEvent],
  );

  const bests: StatsBest[] = [...stats.legBests, ...stats.eventBests];
  const { summary, teams } = stats;
  const hasAnyData = summary.legs > 0 || summary.individualResults > 0 || teams.total > 0;

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
        <StatCard label="Edad actual" value={stats.currentAge === null ? '—' : stats.currentAge} hint={stats.currentAge === null ? 'Sin fecha de nacimiento' : 'años'} />
        <StatCard
          label="Competencias"
          value={summary.competitions}
          hint={`${summary.competitionsLastYear} en los últimos 12 meses`}
        />
        <StatCard
          label="Postas"
          value={teams.total}
          hint={teams.podiums.first + teams.podiums.second + teams.podiums.third > 0 ? `${teams.podiums.first + teams.podiums.second + teams.podiums.third} en el podio` : undefined}
        />
        <StatCard label="Pasadas" value={summary.legs} hint={summary.individualResults > 0 ? `+ ${summary.individualResults} pruebas individuales` : undefined} />
        <StatCard label="Metros nadados" value={`${summary.totalLegMeters.toLocaleString('es-AR')} m`} hint="en pasadas de posta" />
      </div>

      {!hasAnyData && (
        <Card>
          <Empty>Todavía no hay tiempos ni postas para mostrar estadísticas.</Empty>
        </Card>
      )}

      {bests.length > 0 && (
        <Card title="Mejores tiempos" actions={summary.firstCompetitionDate ? <span className="text-xs text-slate-500">Desde {formatDate(summary.firstCompetitionDate)}</span> : undefined}>
          {bests.length === 0 ? (
            <Empty>Todavía no hay tiempos oficiales.</Empty>
          ) : (
            <Table>
              <thead className="bg-slate-50">
                <tr>
                  <Th>Prueba</Th>
                  <Th>Mejor tiempo</Th>
                  <Th>Edad</Th>
                  <Th>Fecha</Th>
                  <Th>Competencia</Th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {bests.map((b) => (
                  <tr key={`${b.kind}-${b.label}`}>
                    <Td className="font-medium">{b.label}</Td>
                    <Td className="font-mono font-semibold">{formatSwimTime(b.timeMs)}</Td>
                    <Td>{ageLabel(b.age)}</Td>
                    <Td>{formatDate(b.competitionDate)}</Td>
                    <Td className="max-w-[16rem] truncate">{b.competitionName}</Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          )}
        </Card>
      )}

      {distances.length > 0 && (
        <Card
          title="Pasadas por distancia"
          actions={
            distances.length > 1 ? (
              <Select value={selectedDistance} onChange={(e) => setDistance(Number(e.target.value))} className="w-40">
                {distances.map((d) => (
                  <option key={d.distanceMeters} value={d.distanceMeters}>
                    Pasadas de {d.distanceMeters} m
                  </option>
                ))}
              </Select>
            ) : undefined
          }
        >
          <Table>
            <thead className="bg-slate-50">
              <tr>
                <Th>Distancia</Th>
                <Th>Pasadas</Th>
                <Th>Mejor</Th>
                <Th>Promedio</Th>
                <Th>Peor</Th>
                <Th>Desvío</Th>
                <Th>Constancia</Th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {distances.map((d) => (
                <tr key={d.distanceMeters} className={d.distanceMeters === selectedDistance ? 'bg-brand-50/50' : ''}>
                  <Td className="font-medium">{d.distanceMeters} m</Td>
                  <Td>{d.passes}</Td>
                  <Td className="font-mono">{formatSwimTime(d.bestMs)}</Td>
                  <Td className="font-mono">{formatSwimTime(d.averageMs)}</Td>
                  <Td className="font-mono">{formatSwimTime(d.worstMs)}</Td>
                  <Td className="font-mono">{d.stdDevMs === null ? '—' : `±${formatSwimTime(d.stdDevMs)}`}</Td>
                  <Td>
                    {d.cvPercent === null ? (
                      '—'
                    ) : (
                      <Badge tone={d.cvPercent <= 4 ? 'green' : d.cvPercent <= 8 ? 'amber' : 'rose'}>
                        {d.cvPercent <= 4 ? 'Muy constante' : d.cvPercent <= 8 ? 'Constante' : 'Variable'} · {d.cvPercent}%
                      </Badge>
                    )}
                  </Td>
                </tr>
              ))}
            </tbody>
          </Table>
          <p className="mt-2 text-xs text-slate-500">
            Constancia: desvío estándar sobre el promedio (menor es más parejo). Los tiempos de distintas distancias no se mezclan.
          </p>
        </Card>
      )}

      {selected && (
        <Card title={`Evolución del tiempo promedio · pasadas de ${selectedDistance} m`}>
          {evolution.length < 2 ? (
            <Empty>Hacen falta pasadas de {selectedDistance} m en al menos dos competencias para ver la evolución.</Empty>
          ) : (
            <div className="h-72">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={evolution} margin={{ left: 0, right: 12, top: 8 }}>
                  <CartesianGrid strokeDasharray="3 3" />
                  <XAxis dataKey="label" tick={{ fontSize: 11 }} />
                  <YAxis domain={['dataMin - 1', 'dataMax + 1']} tickFormatter={(v) => `${Number(v).toFixed(1)}s`} width={52} />
                  <Tooltip
                    formatter={(v: number, name) => [`${v.toFixed(2)} s`, name]}
                    labelFormatter={(label, payload) => {
                      const p = payload?.[0]?.payload;
                      return p ? `${label} · ${p.competencia} (${p.pasadas} ${p.pasadas === 1 ? 'pasada' : 'pasadas'})` : String(label);
                    }}
                  />
                  <Legend />
                  <Line type="monotone" dataKey="Peor" stroke="#cbd5e1" strokeWidth={1.5} dot={{ r: 2 }} />
                  <Line type="monotone" dataKey="Promedio" stroke="#0284c7" strokeWidth={2.5} dot />
                  <Line type="monotone" dataKey="Mejor" stroke="#059669" strokeWidth={1.5} dot={{ r: 2 }} />
                </LineChart>
              </ResponsiveContainer>
            </div>
          )}
          <p className="mt-2 text-xs text-slate-500">El eje muestra la fecha y la edad (a = años) que tenía en cada competencia.</p>
        </Card>
      )}

      {selected && scatter.length >= 2 && (
        <Card title={`Cada pasada en el tiempo · ${selectedDistance} m`}>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <ScatterChart margin={{ left: 0, right: 12, top: 8 }}>
                <CartesianGrid strokeDasharray="3 3" />
                <XAxis
                  type="number"
                  dataKey="x"
                  domain={['dataMin - 604800000', 'dataMax + 604800000']}
                  tickFormatter={(v) => formatDate(new Date(v).toISOString().slice(0, 10))}
                  tick={{ fontSize: 11 }}
                />
                <YAxis type="number" dataKey="y" domain={['dataMin - 1', 'dataMax + 1']} tickFormatter={(v) => `${Number(v).toFixed(1)}s`} width={52} />
                <Tooltip
                  cursor={{ strokeDasharray: '3 3' }}
                  content={({ payload }) => {
                    const p = payload?.[0]?.payload as (typeof scatter)[number] | undefined;
                    if (!p) return null;
                    return (
                      <div className="rounded-lg bg-white p-2 text-xs shadow ring-1 ring-slate-200">
                        <p className="font-semibold">{p.y.toFixed(2)} s</p>
                        <p>
                          {formatDate(new Date(p.x).toISOString().slice(0, 10))} · {ageLabel(p.edad)}
                        </p>
                        <p className="text-slate-500">
                          {p.competencia} · {p.equipo}
                        </p>
                      </div>
                    );
                  }}
                />
                <Scatter data={scatter} fill="#0284c7" />
              </ScatterChart>
            </ResponsiveContainer>
          </div>
        </Card>
      )}

      {distances.length > 0 && (
        <Card title="Mejora">
          <Table>
            <thead className="bg-slate-50">
              <tr>
                <Th>Distancia</Th>
                <Th>Promedio primera competencia</Th>
                <Th>Promedio última</Th>
                <Th>Mejora del promedio</Th>
                <Th>Mejora de la mejor marca</Th>
                <Th>Últimos 12 meses</Th>
                <Th>Año anterior</Th>
                <Th>Año contra año</Th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {distances.map((d) => (
                <tr key={d.distanceMeters}>
                  <Td className="font-medium">{d.distanceMeters} m</Td>
                  <Td className="font-mono">{formatSwimTime(d.firstCompetitionAverageMs)}</Td>
                  <Td className="font-mono">{formatSwimTime(d.lastCompetitionAverageMs)}</Td>
                  <Td>
                    <Improvement ms={d.averageImprovementMs} />
                  </Td>
                  <Td>
                    <Improvement ms={d.bestImprovementMs} />
                  </Td>
                  <Td className="font-mono">{formatSwimTime(d.lastYearAverageMs)}</Td>
                  <Td className="font-mono">{formatSwimTime(d.previousYearAverageMs)}</Td>
                  <Td>
                    <Improvement ms={d.yearOverYearMs} />
                  </Td>
                </tr>
              ))}
            </tbody>
          </Table>
          <p className="mt-2 text-xs text-slate-500">
            Se compara la primera competencia con la última, y los últimos 12 meses con los 12 anteriores (solo si hay pasadas en ambos períodos).
          </p>
        </Card>
      )}

      {selected && byAge.length > 0 && (
        <Card title={`Tiempos según la edad · pasadas de ${selectedDistance} m`}>
          <div className="h-60">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={byAge} margin={{ left: 0, right: 12, top: 8 }}>
                <CartesianGrid strokeDasharray="3 3" />
                <XAxis dataKey="edad" tick={{ fontSize: 11 }} />
                <YAxis domain={['dataMin - 2', 'dataMax + 1']} tickFormatter={(v) => `${Number(v).toFixed(0)}s`} width={44} />
                <Tooltip formatter={(v: number, name) => [`${v.toFixed(2)} s`, name]} />
                <Legend />
                <Bar dataKey="Promedio" fill="#0284c7" radius={[4, 4, 0, 0]} />
                <Bar dataKey="Mejor" fill="#059669" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Card>
      )}

      {stats.declared && (
        <Card title="Tiempo declarado de 50 m libre vs. real">
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <StatCard label="Declarado" value={<span className="font-mono">{formatSwimTime(stats.declared.declaredMs)}</span>} />
            <StatCard
              label="Mejor real"
              value={<span className="font-mono">{formatSwimTime(stats.declared.bestMs)}</span>}
              hint={`${stats.declared.diffBestMs <= 0 ? '' : '+'}${(stats.declared.diffBestMs / 1000).toFixed(2)} s vs. declarado`}
            />
            <StatCard
              label="Promedio real"
              value={<span className="font-mono">{formatSwimTime(stats.declared.averageMs)}</span>}
              hint={`${stats.declared.diffAverageMs <= 0 ? '' : '+'}${(stats.declared.diffAverageMs / 1000).toFixed(2)} s vs. declarado`}
            />
            <StatCard
              label="Lectura"
              value={stats.declared.diffAverageMs <= 0 ? 'Rinde lo declarado' : 'Rinde menos'}
              hint="Se compara con sus pasadas de 50 m en postas"
            />
          </div>
        </Card>
      )}

      {ranking && (
        <Card title="Ranking en pasadas de 50 m" actions={ranking.ageGroup ? <Badge tone="sky">Grupo: {ranking.ageGroup.label}</Badge> : undefined}>
          <div className="grid gap-3 md:grid-cols-2">
            <RankingLine title="Por mejor tiempo" metric={ranking.best50} />
            <RankingLine
              title="Por promedio"
              metric={ranking.average50}
              note={`Hacen falta al menos ${MIN_PASSES_FOR_AVERAGE_RANKING} pasadas de 50 m.`}
            />
          </div>
          <p className="mt-2 text-xs text-slate-500">
            Se compara con todos los nadadores del padrón que tienen pasadas de 50 m en postas; el grupo se define por la edad actual.
            {ranking.ageGroup && ` En su grupo hay ${ranking.swimmersInGroup} nadadores.`}
          </p>
        </Card>
      )}

      <Card title="Postas">
        {teams.total === 0 ? (
          <Empty>Todavía no participó en postas con resultados.</Empty>
        ) : (
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
              <StatCard label="Postas" value={teams.total} />
              <StatCard label="Con puesto oficial" value={teams.withPosition} />
              <StatCard
                label="Podios"
                value={teams.podiums.first + teams.podiums.second + teams.podiums.third}
                hint={`${teams.podiums.first} oro · ${teams.podiums.second} plata · ${teams.podiums.third} bronce`}
              />
              <StatCard label="Metros de sus equipos" value={`${teams.totalTeamMeters.toLocaleString('es-AR')} m`} />
            </div>
            <div className="grid gap-4 md:grid-cols-2">
              <div>
                <p className="mb-1 text-sm font-medium text-slate-700">Compañeros frecuentes</p>
                {teams.topTeammates.length === 0 ? (
                  <Empty>Sin datos.</Empty>
                ) : (
                  <ul className="divide-y divide-slate-100 text-sm">
                    {teams.topTeammates.map((t) => (
                      <li key={t.name} className="flex justify-between py-1.5">
                        <span>{t.name}</span>
                        <span className="text-slate-500">
                          {t.count} {t.count === 1 ? 'posta' : 'postas'}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
              <div>
                <p className="mb-1 text-sm font-medium text-slate-700">Categorías de equipo</p>
                <ul className="divide-y divide-slate-100 text-sm">
                  {teams.byCategory.map((c) => (
                    <li key={c.name} className="flex justify-between py-1.5">
                      <span>{c.name}</span>
                      <span className="text-slate-500">{c.count}</span>
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          </div>
        )}
      </Card>

      {stats.individualPoints.length > 0 && (
        <Card
          title="Pruebas individuales"
          actions={
            events.length > 1 ? (
              <Select value={chartEvent} onChange={(e) => setEventId(e.target.value)} className="w-56">
                {events.map(([id, name]) => (
                  <option key={id} value={id}>
                    {name}
                  </option>
                ))}
              </Select>
            ) : undefined
          }
        >
          {eventSeries.length >= 2 && (
            <div className="mb-4 h-56">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={eventSeries} margin={{ left: 0, right: 12, top: 8 }}>
                  <CartesianGrid strokeDasharray="3 3" />
                  <XAxis dataKey="label" tick={{ fontSize: 11 }} />
                  <YAxis domain={['dataMin - 1', 'dataMax + 1']} tickFormatter={(v) => `${Number(v).toFixed(1)}s`} width={52} />
                  <Tooltip
                    formatter={(v: number) => `${v.toFixed(2)} s`}
                    labelFormatter={(label, payload) => `${label} · ${payload?.[0]?.payload?.competencia ?? ''}`}
                  />
                  <Line type="monotone" dataKey="Tiempo" stroke="#0284c7" strokeWidth={2.5} dot />
                </LineChart>
              </ResponsiveContainer>
            </div>
          )}
          <Table>
            <thead className="bg-slate-50">
              <tr>
                <Th>Fecha</Th>
                <Th>Edad</Th>
                <Th>Competencia</Th>
                <Th>Prueba</Th>
                <Th>Tiempo</Th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {[...stats.individualPoints].reverse().map((p, i) => (
                <tr key={i}>
                  <Td>{formatDate(p.competitionDate)}</Td>
                  <Td>{ageLabel(p.age)}</Td>
                  <Td>{p.competitionName}</Td>
                  <Td>{p.eventName}</Td>
                  <Td className="font-mono">{formatSwimTime(p.timeMs)}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
        </Card>
      )}

      {stats.legPoints.length > 0 && (
        <Card title="Detalle de cada pasada">
          <details>
            <summary className="cursor-pointer text-sm text-brand-700">Ver las {stats.legPoints.length} pasadas</summary>
            <Table>
              <thead className="bg-slate-50">
                <tr>
                  <Th>Fecha</Th>
                  <Th>Edad</Th>
                  <Th>Competencia</Th>
                  <Th>Equipo</Th>
                  <Th>Pasada</Th>
                  <Th>Distancia</Th>
                  <Th>Tiempo</Th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {[...stats.legPoints].reverse().map((p, i) => (
                  <tr key={i}>
                    <Td>{formatDate(p.competitionDate)}</Td>
                    <Td>{ageLabel(p.age)}</Td>
                    <Td>{p.competitionName}</Td>
                    <Td>{p.teamName}</Td>
                    <Td>{p.legNumber}</Td>
                    <Td>{p.distanceMeters} m</Td>
                    <Td className="font-mono">{formatSwimTime(p.timeMs)}</Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          </details>
        </Card>
      )}
    </div>
  );
}
