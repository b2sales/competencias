import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AGE_GROUPS,
  MIN_PASSES_FOR_AVERAGE_RANKING,
  formatSwimTime,
  rankSwimmer,
  type Competition,
  type RankingRow,
  type SwimmerStats,
} from '@competencias/shared';
import { api, errorMessage } from '../../api';
import { Alert, Card, Field, Input, PageTitle, Select, Spinner, StatCard, Table, Td, Th } from '../../components/ui';
import { formatDate, genderCategoryLabel, genderLabel, ordinal, typeLabel } from '../../format';
import { StatsTab } from './tabs/StatsTab';
import { SwimmerStatsPanel } from '../../components/SwimmerStatsPanel';

/** Nadador del padrón con su mejor y promedio de 50 m en pasadas de posta. */
interface RankedSwimmer extends RankingRow {
  firstName: string;
  lastName: string;
  birthDate: string | null;
}

interface SwimmerDetail {
  profile: { dni: string; firstName: string; lastName: string; gender: 'M' | 'F'; birthDate: string; time50mFreeMs: number | null } | null;
  stats: SwimmerStats;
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

type SwimmerSort = 'name' | 'best' | 'average' | 'passes';

function SwimmerStats() {
  const [swimmers, setSwimmers] = useState<RankedSwimmer[] | null>(null);
  const [search, setSearch] = useState('');
  const [gender, setGender] = useState('');
  const [ageGroup, setAgeGroup] = useState('');
  const [sort, setSort] = useState<SwimmerSort>('name');
  const [selected, setSelected] = useState<string | null>(null);
  const [detail, setDetail] = useState<SwimmerDetail | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api
      .get<{ swimmers: RankedSwimmer[] }>('/api/stats/swimmers/ranking')
      .then((data) => setSwimmers(data.swimmers))
      .catch((err) => setError(errorMessage(err)));
  }, []);

  useEffect(() => {
    if (!selected) return;
    setDetail(null);
    api
      .get<SwimmerDetail>(`/api/stats/swimmers/${selected}`)
      .then(setDetail)
      .catch((err) => setError(errorMessage(err)));
  }, [selected]);

  const filtered = useMemo(() => {
    const term = search.trim().toLowerCase();
    const group = AGE_GROUPS.find((g) => g.value === ageGroup) ?? null;
    const rows = (swimmers ?? []).filter((s) => {
      if (gender && s.gender !== gender) return false;
      if (group && (s.age === null || s.age < group.min || s.age > group.max)) return false;
      return !term || `${s.firstName} ${s.lastName} ${s.dni}`.toLowerCase().includes(term);
    });
    const byTime = (value: (s: RankedSwimmer) => number | null) => (a: RankedSwimmer, b: RankedSwimmer) =>
      (value(a) ?? Infinity) - (value(b) ?? Infinity);
    return rows.sort((a, b) => {
      if (sort === 'best') return byTime((s) => s.best50Ms)(a, b);
      if (sort === 'average') return byTime((s) => (s.passes50 >= MIN_PASSES_FOR_AVERAGE_RANKING ? s.average50Ms : null))(a, b);
      if (sort === 'passes') return b.passes50 - a.passes50;
      return `${a.lastName} ${a.firstName}`.localeCompare(`${b.lastName} ${b.firstName}`, 'es');
    });
  }, [swimmers, search, gender, ageGroup, sort]);

  const ranking = useMemo(() => (selected && swimmers ? rankSwimmer(swimmers, selected) : null), [swimmers, selected]);

  return (
    <div className="grid gap-6 xl:grid-cols-[340px_1fr]">
      {error && (
        <div className="xl:col-span-2">
          <Alert>{error}</Alert>
        </div>
      )}
      <Card title={`Nadadores (${filtered.length}${swimmers && filtered.length !== swimmers.length ? ` de ${swimmers.length}` : ''})`}>
        <div className="mb-3 space-y-2">
          <Input placeholder="Buscar por nombre o DNI" value={search} onChange={(e) => setSearch(e.target.value)} />
          <div className="grid grid-cols-2 gap-2">
            <Select value={gender} onChange={(e) => setGender(e.target.value)}>
              <option value="">Todos los sexos</option>
              <option value="F">Femenino</option>
              <option value="M">Masculino</option>
            </Select>
            <Select value={ageGroup} onChange={(e) => setAgeGroup(e.target.value)}>
              <option value="">Todas las edades</option>
              {AGE_GROUPS.map((g) => (
                <option key={g.value} value={g.value}>
                  {g.label}
                </option>
              ))}
            </Select>
          </div>
          <Select value={sort} onChange={(e) => setSort(e.target.value as SwimmerSort)}>
            <option value="name">Ordenar por apellido</option>
            <option value="best">Ordenar por mejor 50 m (pasadas)</option>
            <option value="average">Ordenar por promedio de 50 m</option>
            <option value="passes">Ordenar por cantidad de pasadas</option>
          </Select>
        </div>
        {!swimmers ? (
          <Spinner />
        ) : filtered.length === 0 ? (
          <p className="py-6 text-center text-sm text-slate-500">Ningún nadador coincide con los filtros.</p>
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
                    {s.age === null ? 'Sin edad' : `${s.age} años`} · {genderLabel(s.gender)} · DNI {s.dni}
                  </span>
                  <span className="block text-xs text-slate-500">
                    {s.passes50 > 0
                      ? `50 m: mejor ${formatSwimTime(s.best50Ms)} · prom. ${formatSwimTime(s.average50Ms)} · ${s.passes50} ${s.passes50 === 1 ? 'pasada' : 'pasadas'}`
                      : 'Sin pasadas de 50 m'}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <div className="min-w-0 space-y-6">
        {!selected && (
          <Card>
            <p className="py-10 text-center text-sm text-slate-500">Elegí un nadador para ver sus estadísticas.</p>
          </Card>
        )}
        {selected && !detail && <Spinner />}
        {detail && (
          <>
            <Card>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-lg font-semibold text-slate-900">
                    {detail.profile ? `${detail.profile.firstName} ${detail.profile.lastName}` : `DNI ${selected}`}
                  </h2>
                  {detail.profile && (
                    <p className="text-sm text-slate-500">
                      {genderLabel(detail.profile.gender)} · DNI {detail.profile.dni}
                      {detail.profile.birthDate ? ` · nació el ${formatDate(detail.profile.birthDate)}` : ''}
                      {detail.stats.currentAge !== null ? ` · ${detail.stats.currentAge} años` : ''}
                    </p>
                  )}
                </div>
              </div>
            </Card>
            <SwimmerStatsPanel stats={detail.stats} ranking={ranking} />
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
