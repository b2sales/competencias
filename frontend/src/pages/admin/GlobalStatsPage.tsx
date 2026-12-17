import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { formatSwimTime, type Competition } from '@competencias/shared';
import { api, errorMessage } from '../../api';
import { Alert, Card, Field, Input, PageTitle, Select, Spinner, StatCard, Table, Td, Th } from '../../components/ui';
import { formatDate, genderCategoryLabel, genderLabel, ordinal, typeLabel } from '../../format';
import { StatsTab } from './tabs/StatsTab';

interface SwimmerListItem {
  dni: string;
  firstName: string;
  lastName: string;
  gender: 'M' | 'F';
  time50mFreeMs: number | null;
}

interface SwimmerDetail {
  profile: { dni: string; firstName: string; lastName: string; gender: 'M' | 'F'; birthDate: string; time50mFreeMs: number | null } | null;
  registrations: { competitionId: string; competitionName: string; competitionDate: string; selectedEventIds: string[] }[];
  history: { competitionName: string; competitionDate: string; eventId: string; eventName: string; status: string; timeMs: number | null; ageCategoryName: string | null }[];
  personalBests: Record<string, number>;
  legs: { competitionName: string; competitionDate: string; teamName: string; legNumber: number; roundNumber: number; distanceMeters: number; timeMs: number }[];
  legSummaries: { distance: string; passes: number; best: number | null; worst: number | null; average: number | null }[];
}

interface TeamStatsPayload {
  teams: {
    external?: boolean;
    competitionName: string;
    competitionDate: string;
    teamName: string;
    eventId: string;
    status: string;
    distanceMeters: number;
    timeMs: number | null;
    ageCategoryName: string;
    genderCategory: string;
    manualPosition?: number | null;
    members: string[];
    timekeepers?: string[];
  }[];
  podiums?: { first: number; second: number; third: number; total: number };
  groups: { key: string; count: number; averageDistanceMeters: number; averageTimeMs: number | null }[];
}

export function GlobalStatsPage() {
  const [section, setSection] = useState<'competencias' | 'individuales' | 'equipos'>('competencias');
  const tabs: { key: typeof section; label: string }[] = [
    { key: 'competencias', label: 'Por competencia' },
    { key: 'individuales', label: 'Individuales' },
    { key: 'equipos', label: 'Por equipo' },
  ];
  return (
    <>
      <PageTitle title="Estadísticas" subtitle="Detalle por competencia, historial por nadador y rendimiento de equipos" />
      <div className="-mx-3 mb-5 flex flex-nowrap gap-1 overflow-x-auto border-b border-slate-200 px-3 sm:mx-0 sm:mb-6 sm:px-0">
        {tabs.map((tab) => (
          <button
            key={tab.key}
            type="button"
            onClick={() => setSection(tab.key)}
            className={`-mb-px shrink-0 whitespace-nowrap border-b-2 px-3.5 py-2 text-sm font-medium sm:px-4 ${section === tab.key ? 'border-brand-600 text-brand-700' : 'border-transparent text-slate-500'}`}
          >
            {tab.label}
          </button>
        ))}
      </div>
      {section === 'competencias' && <CompetitionStatsSection />}
      {section === 'individuales' && <SwimmerStats />}
      {section === 'equipos' && <TeamStats />}
    </>
  );
}

function CompetitionStatsSection() {
  const [competitions, setCompetitions] = useState<Competition[] | null>(null);
  const [selectedId, setSelectedId] = useState('');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api
      .get<{ competitions: Competition[] }>('/api/competitions')
      .then((data) => {
        setCompetitions(data.competitions);
        if (data.competitions.length > 0) setSelectedId(data.competitions[0].id);
      })
      .catch((err) => setError(errorMessage(err)));
  }, []);

  if (error) return <Alert>{error}</Alert>;
  if (!competitions) return <Spinner />;
  if (competitions.length === 0) {
    return (
      <Card>
        <p className="py-6 text-center text-sm text-slate-500">Todavía no hay competencias cargadas.</p>
      </Card>
    );
  }

  const current = competitions.find((c) => c.id === selectedId) ?? competitions[0];

  return (
    <div className="space-y-6">
      <Card>
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="min-w-[260px] flex-1">
            <Field label="Competencia">
              <Select value={current.id} onChange={(e) => setSelectedId(e.target.value)}>
                {competitions.map((c) => (
                  <option key={c.id} value={c.id}>
                    {formatDate(c.date)} · {c.name} ({typeLabel(c.type, c.external)})
                  </option>
                ))}
              </Select>
            </Field>
          </div>
          <Link
            to={`/admin/competencias/${current.id}`}
            className="text-sm font-medium text-brand-700 hover:underline"
          >
            Ir a la competencia →
          </Link>
        </div>
      </Card>

      <StatsTab competitionId={current.id} />
    </div>
  );
}

function SwimmerStats() {
  const [swimmers, setSwimmers] = useState<SwimmerListItem[] | null>(null);
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState<string | null>(null);
  const [detail, setDetail] = useState<SwimmerDetail | null>(null);
  const [eventFilter, setEventFilter] = useState<string>('');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api
      .get<{ swimmers: SwimmerListItem[] }>('/api/stats/swimmers')
      .then((data) => setSwimmers(data.swimmers))
      .catch((err) => setError(errorMessage(err)));
  }, []);

  useEffect(() => {
    if (!selected) return;
    setDetail(null);
    api
      .get<SwimmerDetail>(`/api/stats/swimmers/${selected}`)
      .then((data) => {
        setDetail(data);
        setEventFilter('');
      })
      .catch((err) => setError(errorMessage(err)));
  }, [selected]);

  const filtered = useMemo(() => {
    const term = search.trim().toLowerCase();
    return (swimmers ?? []).filter((s) => !term || `${s.firstName} ${s.lastName} ${s.dni}`.toLowerCase().includes(term));
  }, [swimmers, search]);

  const eventIds = useMemo(() => [...new Set((detail?.history ?? []).map((h) => h.eventId))], [detail]);
  const chartEvent = eventFilter || eventIds[0] || '';
  const chartData = useMemo(() => {
    const rows = (detail?.history ?? []).filter((h) => h.eventId === chartEvent && h.timeMs !== null && h.status === 'OK');
    return rows.map((h) => ({ fecha: formatDate(h.competitionDate), tiempo: h.timeMs! / 1000, competencia: h.competitionName }));
  }, [detail, chartEvent]);

  return (
    <div className="grid gap-6 xl:grid-cols-[320px_1fr]">
      {error && <Alert>{error}</Alert>}
      <Card title={`Nadadores (${swimmers?.length ?? 0})`}>
        <Input placeholder="Buscar por nombre o DNI" value={search} onChange={(e) => setSearch(e.target.value)} className="mb-3" />
        {!swimmers ? (
          <Spinner />
        ) : (
          <ul className="max-h-[70vh] divide-y divide-slate-100 overflow-y-auto rounded-lg ring-1 ring-slate-200">
            {filtered.map((s) => (
              <li key={s.dni}>
                <button
                  type="button"
                  onClick={() => setSelected(s.dni)}
                  className={`w-full px-3 py-2 text-left text-sm hover:bg-slate-50 ${selected === s.dni ? 'bg-brand-50' : ''}`}
                >
                  <span className="font-medium">
                    {s.lastName}, {s.firstName}
                  </span>
                  <span className="block text-xs text-slate-500">
                    DNI {s.dni} · 50m {formatSwimTime(s.time50mFreeMs)}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <div className="space-y-6">
        {!selected && <Card><p className="py-10 text-center text-sm text-slate-500">Elegí un nadador para ver su historial.</p></Card>}
        {selected && !detail && <Spinner />}
        {detail && (
          <>
            <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
              <StatCard
                label="Nadador"
                value={detail.profile ? `${detail.profile.firstName} ${detail.profile.lastName}` : '—'}
                hint={detail.profile ? `${genderLabel(detail.profile.gender)} · DNI ${detail.profile.dni}` : undefined}
              />
              <StatCard label="Competencias" value={detail.registrations.length} />
              <StatCard label="Resultados" value={detail.history.length} />
              <StatCard label="Pasadas en posta" value={detail.legs.length} />
            </div>

            <Card title="Mejores marcas personales">
              {Object.keys(detail.personalBests).length === 0 ? (
                <p className="text-sm text-slate-500">Todavía no hay tiempos oficiales.</p>
              ) : (
                <Table>
                  <thead className="bg-slate-50">
                    <tr>
                      <Th>Prueba</Th>
                      <Th>Mejor tiempo</Th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {Object.entries(detail.personalBests).map(([eventId, ms]) => (
                      <tr key={eventId}>
                        <Td>{detail.history.find((h) => h.eventId === eventId)?.eventName ?? eventId}</Td>
                        <Td className="font-mono font-semibold">{formatSwimTime(ms)}</Td>
                      </tr>
                    ))}
                  </tbody>
                </Table>
              )}
            </Card>

            <Card
              title="Evolución de tiempos"
              actions={
                eventIds.length > 1 ? (
                  <Select value={chartEvent} onChange={(e) => setEventFilter(e.target.value)} className="w-56">
                    {eventIds.map((id) => (
                      <option key={id} value={id}>
                        {detail.history.find((h) => h.eventId === id)?.eventName ?? id}
                      </option>
                    ))}
                  </Select>
                ) : undefined
              }
            >
              {chartData.length < 2 ? (
                <p className="text-sm text-slate-500">Necesitás al menos dos competencias con tiempo para ver la evolución.</p>
              ) : (
                <div className="h-64">
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart data={chartData}>
                      <CartesianGrid strokeDasharray="3 3" />
                      <XAxis dataKey="fecha" tick={{ fontSize: 12 }} />
                      <YAxis domain={['dataMin - 1', 'dataMax + 1']} tickFormatter={(v) => `${v.toFixed(1)}s`} />
                      <Tooltip formatter={(v: number) => `${v.toFixed(2)} s`} labelFormatter={(label, payload) => `${label} · ${payload?.[0]?.payload?.competencia ?? ''}`} />
                      <Legend />
                      <Line type="monotone" dataKey="tiempo" name="Tiempo (s)" stroke="#0284c7" strokeWidth={2} dot />
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              )}
            </Card>

            <Card title="Historial de competencias">
              {detail.history.length === 0 ? (
                <p className="text-sm text-slate-500">Sin resultados individuales cargados.</p>
              ) : (
                <Table>
                  <thead className="bg-slate-50">
                    <tr>
                      <Th>Fecha</Th>
                      <Th>Competencia</Th>
                      <Th>Prueba</Th>
                      <Th>Categoría</Th>
                      <Th>Tiempo</Th>
                      <Th>Estado</Th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {[...detail.history].reverse().map((h, i) => (
                      <tr key={i}>
                        <Td>{formatDate(h.competitionDate)}</Td>
                        <Td>{h.competitionName}</Td>
                        <Td>{h.eventName}</Td>
                        <Td>{h.ageCategoryName ?? '—'}</Td>
                        <Td className="font-mono">{formatSwimTime(h.timeMs)}</Td>
                        <Td>{h.status}</Td>
                      </tr>
                    ))}
                  </tbody>
                </Table>
              )}
            </Card>

            <Card title="Pasadas en posta (pasada por pasada)">
              {detail.legSummaries.length === 0 ? (
                <p className="text-sm text-slate-500">Sin pasadas cargadas.</p>
              ) : (
                <>
                  <Table>
                    <thead className="bg-slate-50">
                      <tr>
                        <Th>Distancia</Th>
                        <Th>Pasadas</Th>
                        <Th>Mejor</Th>
                        <Th>Promedio</Th>
                        <Th>Peor</Th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {detail.legSummaries.map((s) => (
                        <tr key={s.distance}>
                          <Td className="font-medium">{s.distance}</Td>
                          <Td>{s.passes}</Td>
                          <Td className="font-mono">{formatSwimTime(s.best)}</Td>
                          <Td className="font-mono">{formatSwimTime(s.average)}</Td>
                          <Td className="font-mono">{formatSwimTime(s.worst)}</Td>
                        </tr>
                      ))}
                    </tbody>
                  </Table>
                  <details className="mt-4">
                    <summary className="cursor-pointer text-sm text-brand-700">Ver cada pasada</summary>
                    <Table>
                      <thead className="bg-slate-50">
                        <tr>
                          <Th>Fecha</Th>
                          <Th>Equipo</Th>
                          <Th>Vuelta</Th>
                          <Th>Pasada</Th>
                          <Th>Distancia</Th>
                          <Th>Tiempo</Th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {detail.legs.map((leg, i) => (
                          <tr key={i}>
                            <Td>{formatDate(leg.competitionDate)}</Td>
                            <Td>{leg.teamName}</Td>
                            <Td>{leg.roundNumber}</Td>
                            <Td>{leg.legNumber}</Td>
                            <Td>{leg.distanceMeters} m</Td>
                            <Td className="font-mono">{formatSwimTime(leg.timeMs)}</Td>
                          </tr>
                        ))}
                      </tbody>
                    </Table>
                  </details>
                </>
              )}
            </Card>
          </>
        )}
      </div>
    </div>
  );
}

function TeamStats() {
  const [data, setData] = useState<TeamStatsPayload | null>(null);
  const [gender, setGender] = useState('');
  const [category, setCategory] = useState('');
  // Las competencias externas (piletas de terceros) cuentan por defecto.
  const [includeExternal, setIncludeExternal] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api
      .get<TeamStatsPayload>(`/api/stats/teams${includeExternal ? '' : '?externas=0'}`)
      .then(setData)
      .catch((err) => setError(errorMessage(err)));
  }, [includeExternal]);

  const categories = useMemo(() => [...new Set((data?.teams ?? []).map((t) => t.ageCategoryName))].sort(), [data]);
  const rows = useMemo(
    () =>
      (data?.teams ?? []).filter(
        (t) => (!gender || t.genderCategory === gender) && (!category || t.ageCategoryName === category),
      ),
    [data, gender, category],
  );

  if (error) return <Alert>{error}</Alert>;
  if (!data) return <Spinner />;

  return (
    <div className="space-y-6">
      <label className="flex items-center gap-2 text-sm text-slate-700">
        <input type="checkbox" checked={includeExternal} onChange={(e) => setIncludeExternal(e.target.checked)} />
        Incluir competencias externas (piletas de terceros)
      </label>
      {data.podiums && (
        <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
          <StatCard label="1° puestos" value={data.podiums.first} />
          <StatCard label="2° puestos" value={data.podiums.second} />
          <StatCard label="3° puestos" value={data.podiums.third} />
          <StatCard label="Total podios" value={data.podiums.total} />
        </div>
      )}

      <Card title="Promedios por categoría de posta y rama">
        {data.groups.length === 0 ? (
          <p className="text-sm text-slate-500">Todavía no hay postas cargadas.</p>
        ) : (
          <Table>
            <thead className="bg-slate-50">
              <tr>
                <Th>Categoría · Rama</Th>
                <Th>Postas</Th>
                <Th>Metros promedio</Th>
                <Th>Tiempo promedio</Th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {data.groups.map((g) => (
                <tr key={g.key}>
                  <Td className="font-medium">
                    {g.key
                      .split(' · ')
                      .map((part, i) => (i === 0 ? part : genderCategoryLabel(part)))
                      .join(' · ')}
                  </Td>
                  <Td>{g.count}</Td>
                  <Td>{g.averageDistanceMeters} m</Td>
                  <Td className="font-mono">{formatSwimTime(g.averageTimeMs)}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>

      <Card
        title="Historial de equipos"
        actions={
          <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row">
            <Select value={gender} onChange={(e) => setGender(e.target.value)} className="w-full sm:w-44">
              <option value="">Todas las ramas</option>
              <option value="MASCULINA">Masculina</option>
              <option value="FEMENINA">Femenina</option>
              <option value="MIXTA">Mixta</option>
              <option value="UNICA">Única</option>
            </Select>
            <Select value={category} onChange={(e) => setCategory(e.target.value)} className="w-full sm:w-44">
              <option value="">Todas las categorías</option>
              {categories.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </Select>
          </div>
        }
      >
        {rows.length === 0 ? (
          <p className="text-sm text-slate-500">Sin resultados con esos filtros.</p>
        ) : (
          <Table>
            <thead className="bg-slate-50">
              <tr>
                <Th>Fecha</Th>
                <Th>Competencia</Th>
                <Th>Equipo</Th>
                <Th>Integrantes</Th>
                <Th>Categoría</Th>
                <Th>Rama</Th>
                <Th>Metros</Th>
                <Th>Tiempo</Th>
                <Th>Puesto</Th>
                <Th>Cronometró</Th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rows.map((t, i) => (
                <tr key={i} className="align-top">
                  <Td>{formatDate(t.competitionDate)}</Td>
                  <Td>
                    {t.competitionName}
                    {t.external && <span className="ml-1 rounded bg-amber-100 px-1.5 py-0.5 text-xs font-medium text-amber-800">Externa</span>}
                  </Td>
                  <Td className="font-medium">{t.teamName}</Td>
                  <Td className="whitespace-normal text-xs">{t.members.join(', ')}</Td>
                  <Td>{t.ageCategoryName}</Td>
                  <Td>{genderCategoryLabel(t.genderCategory)}</Td>
                  <Td>{t.distanceMeters} m</Td>
                  <Td className="font-mono">{formatSwimTime(t.timeMs)}</Td>
                  <Td className="font-semibold">{t.manualPosition != null ? ordinal(t.manualPosition) : '—'}</Td>
                  <Td className="whitespace-normal text-xs">{t.timekeepers && t.timekeepers.length > 0 ? t.timekeepers.join(', ') : '—'}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>
    </div>
  );
}
