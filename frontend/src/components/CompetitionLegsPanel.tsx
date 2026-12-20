import { useEffect, useState } from 'react';
import { Bar, BarChart, CartesianGrid, Cell, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { formatSwimTime, type CompetitionLegsView } from '@competencias/shared';
import { api, errorMessage } from '../api';
import { Alert, Card, Select, Spinner, Table, Td, Th } from './ui';

/** Pasadas de todos en una competencia, promedio por nadador y ranking. */
export function CompetitionLegsPanel({ path }: { path: string }) {
  const [distance, setDistance] = useState<number | null>(null);
  const [view, setView] = useState<CompetitionLegsView | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setView(null);
    const qs = distance ? `?distancia=${distance}` : '';
    api
      .get<CompetitionLegsView>(`${path}${qs}`)
      .then((data) => {
        setView(data);
        setError(null);
      })
      .catch((err) => setError(errorMessage(err)));
  }, [path, distance]);

  if (error) return <Alert>{error}</Alert>;
  if (!view) return <Spinner />;

  const active = distance ?? view.defaultDistance;
  const chart = view.summaries.map((s) => ({
    name: s.swimmerName,
    promedio: Math.round(s.averageMs / 10) / 100,
    mine: s.mine,
  }));

  return (
    <div className="space-y-4">
      <Card
        title={active ? `Pasadas de ${active} m` : 'Pasadas'}
        actions={
          view.distances.length > 1 ? (
            <Select value={active ?? ''} onChange={(e) => setDistance(Number(e.target.value))} className="w-36">
              {view.distances.map((d) => (
                <option key={d} value={d}>
                  {d} m
                </option>
              ))}
            </Select>
          ) : undefined
        }
      >
        {view.legs.length === 0 ? (
          <p className="text-sm text-slate-500">Todavía no hay pasadas cargadas en esta distancia.</p>
        ) : (
          <Table>
            <thead className="bg-slate-50">
              <tr>
                <Th>Nadador</Th>
                <Th>Equipo</Th>
                <Th>Pasada</Th>
                <Th>Distancia</Th>
                <Th>Tiempo</Th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {view.legs.map((leg, i) => (
                <tr key={i} className={leg.mine ? 'bg-brand-50' : ''}>
                  <Td className="font-medium">{leg.swimmerName}</Td>
                  <Td>{leg.teamName}</Td>
                  <Td>{leg.legNumber}</Td>
                  <Td>{leg.distanceMeters} m</Td>
                  <Td className="font-mono">{formatSwimTime(leg.timeMs)}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>

      {view.summaries.length > 0 && (
        <>
          <Card title="Promedio por competidor">
            <Table>
              <thead className="bg-slate-50">
                <tr>
                  <Th>Puesto</Th>
                  <Th>Nadador</Th>
                  <Th>Pasadas</Th>
                  <Th>Promedio</Th>
                  <Th>Mejor</Th>
                  <Th>Peor</Th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {view.summaries.map((s, i) => (
                  <tr key={`${s.swimmerName}-${s.rankByAverage}-${i}`} className={s.mine ? 'bg-brand-50' : ''}>
                    <Td>{s.rankByAverage}°</Td>
                    <Td className="font-medium">{s.swimmerName}</Td>
                    <Td>{s.passes}</Td>
                    <Td className="font-mono">{formatSwimTime(s.averageMs)}</Td>
                    <Td className="font-mono">{formatSwimTime(s.bestMs)}</Td>
                    <Td className="font-mono">{formatSwimTime(s.worstMs)}</Td>
                  </tr>
                ))}
              </tbody>
            </Table>
            <p className="mt-2 text-xs text-slate-500">El puesto es por promedio de esta distancia. Un tiempo menor queda primero.</p>
          </Card>

          <Card title="Ranking por promedio">
            <div style={{ height: Math.max(220, chart.length * 36) }}>
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={chart} layout="vertical" margin={{ left: 8, right: 16, top: 8 }}>
                  <CartesianGrid strokeDasharray="3 3" />
                  <XAxis type="number" tickFormatter={(v) => `${Number(v).toFixed(1)}s`} />
                  <YAxis type="category" dataKey="name" width={110} tick={{ fontSize: 11 }} />
                  <Tooltip formatter={(v: number) => `${v.toFixed(2)} s`} />
                  <Bar dataKey="promedio" radius={[0, 4, 4, 0]}>
                    {chart.map((row, i) => (
                      <Cell key={`${row.name}-${i}`} fill={row.mine ? '#059669' : '#0284c7'} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
            <p className="mt-2 text-xs text-slate-500">La barra más corta es el mejor promedio. Tu fila, si estás, queda resaltada en las tablas.</p>
          </Card>
        </>
      )}
    </div>
  );
}
