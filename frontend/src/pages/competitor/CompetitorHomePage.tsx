import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { signOut } from 'aws-amplify/auth';
import {
  formatSwimTime,
  type MeDashboard,
  type MeHistoryRow,
  type MeLive,
  type MeStatus,
} from '@competencias/shared';
import { api, errorMessage } from '../../api';
import { Alert, Badge, Button, Card, Field, Input, Spinner, StatCard, Table, Td, Th } from '../../components/ui';
import { formatDate, genderCategoryLabel, typeLabel } from '../../format';
import { rememberDni } from '../../session';
import { usePolling, useThrottledCallback } from '../../hooks';
import { POLL_CONNECTED_MS, POLL_DISCONNECTED_MS, useRealtime } from '../../realtime';
import { LiveCard } from './LiveCard';

type Tab = 'resumen' | 'tiempos' | 'equipos' | 'proximas' | 'perfil';

const TABS: { id: Tab; label: string }[] = [
  { id: 'resumen', label: 'Resumen' },
  { id: 'tiempos', label: 'Mis tiempos' },
  { id: 'equipos', label: 'Mis equipos' },
  { id: 'proximas', label: 'Próximas competencias' },
  { id: 'perfil', label: 'Mi perfil' },
];

/** Línea simple con la evolución de los tiempos de una prueba (de la más antigua a la más reciente). */
function Evolution({ rows }: { rows: MeHistoryRow[] }) {
  const points = rows.filter((r) => r.status === 'OK' && r.timeMs !== null).map((r) => r.timeMs as number);
  if (points.length < 2) return <span className="text-xs text-slate-400">Se necesitan 2 marcas</span>;
  const min = Math.min(...points);
  const max = Math.max(...points);
  const span = max - min || 1;
  const w = 120;
  const h = 32;
  const coords = points.map((p, i) => {
    const x = (i / (points.length - 1)) * (w - 8) + 4;
    // Un tiempo menor es mejor: queda más arriba.
    const y = ((p - min) / span) * (h - 8) + 4;
    return [x, y] as const;
  });
  const improved = points[points.length - 1] <= points[0];
  return (
    <svg width={w} height={h} role="img" aria-label="Evolución de tus tiempos" className="overflow-visible">
      <polyline
        fill="none"
        stroke={improved ? '#059669' : '#d97706'}
        strokeWidth={2}
        points={coords.map(([x, y]) => `${x},${y}`).join(' ')}
      />
      {coords.map(([x, y], i) => (
        <circle key={i} cx={x} cy={y} r={2.5} fill={improved ? '#059669' : '#d97706'} />
      ))}
    </svg>
  );
}

export function CompetitorHomePage() {
  const navigate = useNavigate();
  const [tab, setTab] = useState<Tab>('resumen');
  const [dashboard, setDashboard] = useState<MeDashboard | null>(null);
  const [live, setLive] = useState<MeLive | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadDashboard = useCallback(async () => {
    try {
      const status = await api.get<MeStatus>('/api/me');
      if (!status.linked) {
        navigate('/competidor/vincular', { replace: true });
        return;
      }
      const data = await api.get<MeDashboard>('/api/me/dashboard');
      rememberDni(data.profile.dni);
      setDashboard(data);
      setError(null);
    } catch (err) {
      setError(errorMessage(err));
    }
  }, [navigate]);

  useEffect(() => {
    void loadDashboard();
  }, [loadDashboard]);

  const loadLive = useCallback(async () => {
    try {
      setLive(await api.get<MeLive>('/api/me/live'));
    } catch {
      // Se conserva lo último que se mostró.
    }
  }, []);
  const refreshLive = useThrottledCallback(loadLive, 1000);

  const linked = Boolean(dashboard);
  const liveCompetitions = live?.competitions ?? [];
  const trackedId = liveCompetitions.find((c) => c.tracked)?.competitionId ?? '';

  const { connected } = useRealtime({
    competitionId: trackedId,
    role: 'competitor',
    enabled: Boolean(trackedId),
    onMessage: (message) => {
      if (message.type === 'heat' || message.type === 'board') refreshLive();
    },
    onConnected: refreshLive,
  });

  // Primera carga, y después solo se consulta seguido el día en que compite (con respaldo si no hay WebSocket).
  usePolling(
    refreshLive,
    trackedId ? (connected ? POLL_CONNECTED_MS : POLL_DISCONNECTED_MS) : 60_000,
    linked,
  );

  async function logout() {
    await signOut().catch(() => undefined);
    navigate('/competidor/ingresar', { replace: true });
  }

  const historyByEvent = useMemo(() => {
    const groups = new Map<string, MeHistoryRow[]>();
    for (const row of [...(dashboard?.history ?? [])].sort((a, b) => a.competitionDate.localeCompare(b.competitionDate))) {
      const bucket = groups.get(row.eventName) ?? [];
      bucket.push(row);
      groups.set(row.eventName, bucket);
    }
    return groups;
  }, [dashboard]);

  return (
    <div className="min-h-screen bg-slate-50">
      <header className="flex items-center justify-between bg-white px-4 py-3 shadow-sm">
        <div className="flex items-center gap-3">
          <img src="/logo.jpg" alt="Piletas Pacífico" className="h-10 w-10 object-contain" />
          <div>
            <p className="text-xs uppercase tracking-wide text-brand-700">Piletas Pacífico</p>
            <p className="font-semibold text-navy">
              {dashboard ? `Hola, ${dashboard.profile.firstName}` : 'Panel del competidor'}
            </p>
          </div>
        </div>
        <Button variant="ghost" size="sm" onClick={logout}>
          Salir
        </Button>
      </header>

      <main className="mx-auto max-w-3xl space-y-4 p-4">
        {error && <Alert>{error}</Alert>}
        {!dashboard && !error && <Spinner />}

        {dashboard && (
          <>
            {liveCompetitions.map((competition) => (
              <LiveCard key={competition.competitionId} live={competition} connected={connected} />
            ))}

            <nav className="flex gap-1 overflow-x-auto rounded-xl bg-white p-1 ring-1 ring-slate-200">
              {TABS.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setTab(item.id)}
                  className={`whitespace-nowrap rounded-lg px-3 py-2 text-sm font-medium ${
                    tab === item.id ? 'bg-brand-100 text-brand-800' : 'text-slate-600 hover:bg-slate-100'
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </nav>

            {tab === 'resumen' && (
              <>
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                  <StatCard
                    label="Competencias, último año"
                    value={dashboard.summary.participationsLastYear}
                    hint={`${formatDate(dashboard.summary.periodFrom)} a ${formatDate(dashboard.summary.periodTo)}`}
                  />
                  <StatCard label="Competencias, total" value={dashboard.summary.participationsTotal} />
                  <StatCard label="Equipos" value={dashboard.summary.teamsTotal} />
                  <StatCard label="Pruebas con marca" value={dashboard.personalBests.length} />
                </div>

                <Card title="Mejores tiempos">
                  {dashboard.personalBests.length === 0 ? (
                    <p className="text-sm text-slate-500">Todavía no tenés tiempos registrados en pruebas individuales.</p>
                  ) : (
                    <ul className="divide-y divide-slate-100">
                      {dashboard.personalBests.map((best) => (
                        <li key={best.eventId} className="flex items-center justify-between gap-3 py-2 text-sm">
                          <span>
                            <span className="font-medium text-slate-900">{best.eventName}</span>
                            <span className="block text-xs text-slate-500">
                              {best.competitionName} · {formatDate(best.competitionDate)}
                            </span>
                          </span>
                          <span className="text-lg font-bold tabular-nums text-navy">{formatSwimTime(best.timeMs)}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </Card>

                <Card title="Tus competencias">
                  {dashboard.participations.length === 0 ? (
                    <p className="text-sm text-slate-500">Todavía no te anotaste en ninguna competencia.</p>
                  ) : (
                    <ul className="divide-y divide-slate-100">
                      {dashboard.participations.map((p) => (
                        <li key={p.competitionId} className="flex items-center justify-between gap-3 py-2 text-sm">
                          <span className="font-medium text-slate-900">{p.competitionName}</span>
                          <span className="text-slate-500">{formatDate(p.competitionDate)}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </Card>
              </>
            )}

            {tab === 'tiempos' && (
              <>
                <Card title="Evolución por prueba">
                  {historyByEvent.size === 0 ? (
                    <p className="text-sm text-slate-500">Cuando se carguen tus tiempos, vas a ver tu evolución acá.</p>
                  ) : (
                    <ul className="divide-y divide-slate-100">
                      {[...historyByEvent.entries()].map(([eventName, rows]) => {
                        const ok = rows.filter((r) => r.status === 'OK' && r.timeMs !== null);
                        const best = ok.length ? Math.min(...ok.map((r) => r.timeMs as number)) : null;
                        return (
                          <li key={eventName} className="flex items-center justify-between gap-3 py-3 text-sm">
                            <span>
                              <span className="font-medium text-slate-900">{eventName}</span>
                              <span className="block text-xs text-slate-500">
                                {rows.length} {rows.length === 1 ? 'participación' : 'participaciones'} · mejor {formatSwimTime(best)}
                              </span>
                            </span>
                            <Evolution rows={rows} />
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </Card>

                <Card title="Historial">
                  {dashboard.history.length === 0 ? (
                    <p className="text-sm text-slate-500">Sin resultados individuales todavía.</p>
                  ) : (
                    <Table>
                      <thead>
                        <tr>
                          <Th>Fecha</Th>
                          <Th>Competencia</Th>
                          <Th>Prueba</Th>
                          <Th>Tiempo</Th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {dashboard.history.map((row) => (
                          <tr key={`${row.competitionId}-${row.eventId}`}>
                            <Td>{formatDate(row.competitionDate)}</Td>
                            <Td>{row.competitionName}</Td>
                            <Td>{row.eventName}</Td>
                            <Td className="font-semibold tabular-nums">
                              {row.status === 'OK' ? formatSwimTime(row.timeMs) : row.status}
                            </Td>
                          </tr>
                        ))}
                      </tbody>
                    </Table>
                  )}
                </Card>

                {dashboard.legSummaries.length > 0 && (
                  <Card title="Tus pasadas en postas">
                    <Table>
                      <thead>
                        <tr>
                          <Th>Distancia</Th>
                          <Th>Pasadas</Th>
                          <Th>Mejor</Th>
                          <Th>Promedio</Th>
                          <Th>Peor</Th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {dashboard.legSummaries.map((s) => (
                          <tr key={s.distance}>
                            <Td className="font-medium">{s.distance}</Td>
                            <Td>{s.passes}</Td>
                            <Td className="tabular-nums">{formatSwimTime(s.best)}</Td>
                            <Td className="tabular-nums">{formatSwimTime(s.average)}</Td>
                            <Td className="tabular-nums">{formatSwimTime(s.worst)}</Td>
                          </tr>
                        ))}
                      </tbody>
                    </Table>
                  </Card>
                )}
              </>
            )}

            {tab === 'equipos' && (
              <>
                {dashboard.teams.length === 0 && (
                  <Card>
                    <p className="text-sm text-slate-500">Todavía no participaste en ninguna posta con resultados.</p>
                  </Card>
                )}
                {dashboard.teams.map((team) => (
                  <Card
                    key={`${team.competitionId}-${team.teamName}`}
                    title={team.teamName}
                    actions={
                      team.manualPosition ? (
                        <Badge tone={team.manualPosition <= 3 ? 'green' : 'slate'}>{team.manualPosition}° puesto</Badge>
                      ) : undefined
                    }
                  >
                    <p className="text-sm text-slate-500">
                      {team.competitionName} · {formatDate(team.competitionDate)}
                      {team.ageCategoryName ? ` · ${team.ageCategoryName}` : ''} · {genderCategoryLabel(team.genderCategory)}
                    </p>
                    <div className="mt-3 grid grid-cols-2 gap-3 text-center">
                      <div className="rounded-xl bg-slate-50 p-3">
                        <p className="text-xs text-slate-500">Metros del equipo</p>
                        <p className="text-lg font-bold text-slate-900">{team.distanceMeters.toLocaleString('es-AR')} m</p>
                      </div>
                      <div className="rounded-xl bg-slate-50 p-3">
                        <p className="text-xs text-slate-500">Tus pasadas</p>
                        <p className="text-lg font-bold text-slate-900">{team.myLegs.length}</p>
                      </div>
                    </div>
                    {team.teammates.length > 0 && (
                      <p className="mt-3 text-sm text-slate-600">Compañeros: {team.teammates.join(', ')}</p>
                    )}
                    {team.myLegs.length > 0 && (
                      <p className="mt-1 text-xs text-slate-500">
                        {team.myLegs.map((l) => `${l.distanceMeters} m en ${formatSwimTime(l.timeMs)}`).join(' · ')}
                      </p>
                    )}
                  </Card>
                ))}
              </>
            )}

            {tab === 'proximas' && (
              <>
                {dashboard.upcoming.length === 0 && (
                  <Card>
                    <p className="text-sm text-slate-500">No hay competencias próximas por ahora. Volvé a mirar más adelante.</p>
                  </Card>
                )}
                {dashboard.upcoming.map((competition) => (
                  <Card key={competition.id}>
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <h3 className="font-semibold text-slate-900">{competition.name}</h3>
                        <p className="text-sm text-slate-500">
                          {formatDate(competition.date)} · {competition.location}
                        </p>
                        <p className="text-xs text-slate-500">
                          {typeLabel(competition.type, competition.external)} · inscripción hasta {formatDate(competition.registrationDeadline)}
                        </p>
                      </div>
                      {competition.registered ? (
                        <Badge tone="green">Ya estás anotado</Badge>
                      ) : competition.registrationOpen ? (
                        <Link
                          to={`/inscripcion/${competition.id}`}
                          className="inline-flex items-center rounded-lg bg-brand-600 px-3 py-2 text-sm font-medium text-white hover:bg-brand-700"
                        >
                          Anotarme
                        </Link>
                      ) : (
                        <Badge tone="amber">Inscripción cerrada</Badge>
                      )}
                    </div>
                  </Card>
                ))}
              </>
            )}

            {tab === 'perfil' && <ProfileTab dashboard={dashboard} onSaved={loadDashboard} />}
          </>
        )}
      </main>
    </div>
  );
}

function ProfileTab({ dashboard, onSaved }: { dashboard: MeDashboard; onSaved: () => Promise<void> }) {
  const profile = dashboard.profile;
  const [whatsapp, setWhatsapp] = useState(profile.whatsapp);
  const [trainingSchedule, setTrainingSchedule] = useState(profile.trainingSchedule);
  const [time50, setTime50] = useState(profile.time50mFreeMs ? formatSwimTime(profile.time50mFreeMs) : '');
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ tone: 'green' | 'rose'; text: string } | null>(null);

  async function save(event: FormEvent) {
    event.preventDefault();
    setSaving(true);
    setMessage(null);
    try {
      await api.put('/api/me/profile', { whatsapp, trainingSchedule, time50mFreeTime: time50 });
      await onSaved();
      setMessage({ tone: 'green', text: 'Guardamos tus datos.' });
    } catch (err) {
      setMessage({ tone: 'rose', text: errorMessage(err) });
    } finally {
      setSaving(false);
    }
  }

  return (
    <Card title="Mi perfil">
      <form onSubmit={save} className="space-y-4">
        <p className="text-sm text-slate-600">
          <strong>
            {profile.firstName} {profile.lastName}
          </strong>{' '}
          · DNI {profile.dni} · nacido el {formatDate(profile.birthDate)}
          <span className="block text-xs text-slate-500">
            Si algún dato personal está mal, pedile al organizador que lo corrija.
          </span>
        </p>
        <Field label="WhatsApp">
          <Input value={whatsapp} onChange={(e) => setWhatsapp(e.target.value)} />
        </Field>
        <Field label="Días y horarios en que entrenás">
          <Input value={trainingSchedule} onChange={(e) => setTrainingSchedule(e.target.value)} />
        </Field>
        <Field label="Mejor tiempo en 50 m libre" hint="Ej. 28.45 o 1:05.20">
          <Input value={time50} onChange={(e) => setTime50(e.target.value)} />
        </Field>
        {message && <Alert tone={message.tone}>{message.text}</Alert>}
        <Button type="submit" disabled={saving}>
          {saving ? 'Guardando…' : 'Guardar'}
        </Button>
      </form>
    </Card>
  );
}
