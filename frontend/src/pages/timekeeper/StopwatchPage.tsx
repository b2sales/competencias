import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  formatStopwatch,
  formatSwimTime,
  parseSwimTime,
  roundForLeg,
  scheduledClock,
  teamRoundState,
  swimmerForLeg,
  totalDistance,
  type LegDistance,
  type LiveTeamState,
  type PublicCompetition,
  type ResultStatus,
  type TeamRoundState,
} from '@competencias/shared';
import { HttpError, api, errorMessage } from '../../api';
import { Alert, Button, Card, Field, Input, Select, Spinner } from '../../components/ui';
import { SessionBanner } from '../../components/SessionBanner';
import { formatMeters } from '../../format';
import { LaneCardView } from './LaneCard';
import { usePolling, useThrottledCallback, useWakeLock } from '../../hooks';
import { POLL_CONNECTED_MS, useRealtime } from '../../realtime';
import { serverClock } from '../../serverClock';
import {
  personName,
  scheduleLabel,
  type ClaimResponse,
  type HeatPayload,
  type LivePayload,
  type TeamLockInfo,
  type ViewPayload,
  type ViewTeam,
} from './types';

/** Cada cuánto el celular que cronometra avisa que sigue activo (la reserva dura 2 minutos). */
const HEARTBEAT_MS = 10_000;
/** Cada cuánto consulta si largó la serie (respaldo cuando no hay WebSocket). */
const HEAT_POLL_MS = 3_000;
/** Cada cuánto se actualiza la vista de solo lectura. */
const LIVE_POLL_MS = 2_000;
/** Cada cuánto se refrescan los equipos ocupados en el selector. */
const LOCKS_POLL_MS = 10_000;

/* ----------------------------- Tipos locales ----------------------------- */

interface Leg {
  legNumber: number;
  swimmerDni: string;
  distanceMeters: number;
  timeMs: number;
}

/**
 * Estado de cronometraje de un equipo. Se guarda en el celular en cada cambio
 * (localStorage) y se sincroniza con el backend. Si no hay señal, queda `pendingSync`.
 */
interface LocalState {
  legs: Leg[];
  /** Momento en que se largó la primera pasada (solo local, para el reloj de la posta). */
  postaStartedAt: number | null;
  /** Momento en que se largó la pasada en curso. */
  legStartedAt: number | null;
  extraMeters: number;
  status: ResultStatus;
  /** Posta cerrada: no se pueden cargar más pasadas hasta reabrirla. */
  closed: boolean;
  /** Duración total de la posta en ms, fijada al cerrarla. */
  finishTimeMs: number | null;
  pendingSync: boolean;
  /** Largada (hora del servidor) de la serie a la que pertenece este estado. Si cambia, el estado local ya no sirve. */
  heatStartedAt?: number | null;
}

/**
 * Ronda de una competencia externa: varios equipos que largan juntos. La pantalla de la ronda manda una señal de
 * largada (misma hora para todos) y cada equipo le informa en qué estado está.
 */
export interface RoundHooks {
  startSignal: { nonce: number; at: number } | null;
  /** Se tocó "Iniciar carrera" en un equipo: la pantalla larga a todos los de la ronda. */
  onStartRequest: () => void;
  onState: (teamId: string, state: TeamRoundState) => void;
}

/** Serie programada que ya largó: el reloj sale de `startedAt` (hora del servidor) y no de un botón. */
interface ScheduleInfo {
  startedAt: number;
}

export interface Paths {
  view: string;
  locks: string;
  heat?: (teamId: string) => string;
  order: (teamId: string) => string;
  legs: (teamId: string) => string;
  /** Solo cronometristas con código: reserva del equipo y vista en vivo. */
  claim?: (teamId: string) => string;
  heartbeat?: (teamId: string) => string;
  release?: (teamId: string) => string;
  live?: (teamId: string) => string;
}

interface Props {
  /** "organizer": sesión de Cognito. "teacher": cronometrista que ingresó con el código de la competencia. */
  mode: 'organizer' | 'teacher';
}

/** Estado del equipo publicado por quien lo cronometra, ya convertido al reloj de este celular. */
interface RemoteState {
  payload: LivePayload;
  /** Hora de este celular en la que llegó la respuesta. */
  receivedAt: number;
}

/** Datos que hereda quien toma el control de un equipo que ya estaba corriendo. */
interface AdoptState {
  live: LiveTeamState;
  liveAgeMs: number;
  receivedAt: number;
}

const EMPTY_LOCAL: LocalState = {
  legs: [],
  postaStartedAt: null,
  legStartedAt: null,
  extraMeters: 0,
  status: 'OK',
  closed: false,
  finishTimeMs: null,
  pendingSync: false,
};

const storageKey = (competitionId: string, teamId: string) => `competencias.cronometro.${competitionId}.${teamId}`;

function loadLocal(competitionId: string, teamId: string): LocalState | null {
  try {
    const raw = localStorage.getItem(storageKey(competitionId, teamId));
    return raw ? { ...EMPTY_LOCAL, ...(JSON.parse(raw) as Partial<LocalState>) } : null;
  } catch {
    return null;
  }
}

function clearLocal(competitionId: string, teamId: string) {
  try {
    localStorage.removeItem(storageKey(competitionId, teamId));
  } catch {
    // Storage bloqueado: no hay nada que limpiar.
  }
}

function saveLocal(competitionId: string, teamId: string, state: LocalState) {
  try {
    localStorage.setItem(storageKey(competitionId, teamId), JSON.stringify(state));
  } catch {
    // Si el storage está lleno o bloqueado, seguimos con el estado en memoria.
  }
}

/** Parte del estado que el backend guarda. Sirve para saber si lo que enviamos sigue vigente. */
function payloadKey(state: LocalState): string {
  return JSON.stringify({
    legs: state.legs,
    extraMeters: state.extraMeters,
    status: state.status,
    finishTimeMs: state.finishTimeMs,
  });
}

/* -------------------------------- Página --------------------------------- */

/** Rutas de la API para un cronometrista con código. */
export function teacherPaths(competitionId: string): Paths {
  const base = `/api/timekeeper/competitions/${competitionId}`;
  return {
    view: base,
    locks: `${base}/locks`,
    order: (teamId: string) => `${base}/teams/${teamId}/order`,
    legs: (teamId: string) => `${base}/teams/${teamId}/legs`,
    claim: (teamId: string) => `${base}/teams/${teamId}/claim`,
    heartbeat: (teamId: string) => `${base}/teams/${teamId}/heartbeat`,
    release: (teamId: string) => `${base}/teams/${teamId}/release`,
    live: (teamId: string) => `${base}/teams/${teamId}/live`,
    heat: (teamId: string) => `${base}/teams/${teamId}/heat`,
  };
}

/** Equipo con el que abre la pantalla: el de la serie en marcha o, si no hay, el de la próxima serie. */
function defaultTeamId(teams: ViewTeam[]): string {
  const running = teams.find((t) => t.schedule?.status === 'RUNNING');
  if (running) return running.id;
  const pending = teams
    .filter((t) => t.schedule?.status === 'PENDING')
    .sort((a, b) => (a.schedule?.order ?? 0) - (b.schedule?.order ?? 0))[0];
  return (pending ?? teams[0]).id;
}

export function StopwatchPage({ mode }: Props) {
  const { id = '' } = useParams();
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();

  const paths: Paths = useMemo(() => {
    if (mode === 'teacher') return teacherPaths(id);
    const base = `/api/competitions/${id}`;
    return {
      view: `${base}/timekeeper-view`,
      locks: `${base}/locks`,
      order: (teamId: string) => `${base}/teams/${teamId}/order`,
      legs: (teamId: string) => `${base}/teams/${teamId}/legs`,
      heat: (teamId: string) => `${base}/teams/${teamId}/heat`,
    };
  }, [mode, id]);

  const [view, setView] = useState<ViewPayload | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [teamId, setTeamId] = useState<string>(searchParams.get('team') ?? '');
  const [now, setNow] = useState(() => Date.now());

  async function load() {
    try {
      const data = await api.get<ViewPayload>(paths.view);
      setView(data);
      setLoadError(null);
    } catch (err) {
      setLoadError(errorMessage(err));
    }
  }

  useEffect(() => {
    void load();
    // load depende de paths, que es estable mientras no cambie la competencia
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [paths.view]);

  // Reloj de 10 Hz: alimenta los cronómetros en pantalla.
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 100);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!view || view.teams.length === 0) return;
    if (!teamId || !view.teams.some((t) => t.id === teamId)) {
      setTeamId(defaultTeamId(view.teams));
    }
  }, [view, teamId]);

  // Equipos que ya tienen cronometrista: se refresca solo para que el selector muestre quién está ocupado.
  const [locks, setLocks] = useState<TeamLockInfo[]>([]);
  useEffect(() => {
    if (view) setLocks(view.locks ?? []);
  }, [view]);
  useEffect(() => {
    const timer = setInterval(() => {
      api
        .get<{ locks: TeamLockInfo[] }>(paths.locks)
        .then((data) => setLocks(data.locks))
        .catch(() => undefined);
    }, LOCKS_POLL_MS);
    return () => clearInterval(timer);
  }, [paths.locks]);

  function chooseTeam(next: string) {
    setTeamId(next);
    setSearchParams({ team: next }, { replace: true });
  }

  if (loadError) {
    return (
      <div className="mx-auto max-w-2xl space-y-4 p-4">
        <Alert>{loadError}</Alert>
        <Button variant="secondary" onClick={() => navigate(-1)}>
          Volver
        </Button>
      </div>
    );
  }
  if (!view) return <Spinner />;

  const team = view.teams.find((t) => t.id === teamId) ?? null;
  const lockByTeam = new Map(locks.map((l) => [l.teamId, l]));
  const teamLock = team ? lockByTeam.get(team.id) : undefined;
  const backLink = mode === 'teacher' ? '/profesor' : `/admin/competencias/${id}?tab=resultados`;

  return (
    <div className="mx-auto max-w-3xl space-y-4 p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Link to={backLink} className="text-sm text-brand-700 hover:underline">
          ← Volver
        </Link>
        <p className="text-sm text-slate-500">{view.competition.name}</p>
      </div>
      {mode === 'teacher' && <SessionBanner />}

      {view.teams.length === 0 ? (
        <Alert tone="amber">Todavía no hay equipos armados para esta competencia.</Alert>
      ) : (
        <>
          <Select value={teamId} onChange={(e) => chooseTeam(e.target.value)} className="text-base font-semibold">
            {view.teams.map((t) => {
              const lock = lockByTeam.get(t.id);
              return (
                <option key={t.id} value={t.id}>
                  {lock ? '● ' : ''}
                  {t.name}
                  {t.schedule ? ` · ${scheduleLabel(t.schedule)}` : ''} · {t.members.length} integrantes
                  {lock ? ` · cronometra ${personName(lock)}` : ''}
                </option>
              );
            })}
          </Select>
          {team && mode === 'teacher' && (
            <TeacherTeamGate
              key={team.id}
              competition={view.competition}
              team={team}
              paths={paths}
              now={now}
              onReordered={load}
            />
          )}
          {team && mode === 'organizer' && (
            <>
              {teamLock && (
                <Alert tone="amber">
                  Este equipo lo está cronometrando <strong>{personName(teamLock)}</strong>. Como organizador podés corregir
                  tiempos igual, pero evitá pisar lo que está cargando.
                </Alert>
              )}
              <OrganizerTeamGate
                key={team.id}
                competition={view.competition}
                team={team}
                paths={paths}
                now={now}
                onReload={load}
              />
            </>
          )}
        </>
      )}
    </div>
  );
}

/* ------------------- Cronómetro del organizador (sin reserva) ---------------- */

/**
 * Pantalla del organizador: no reserva el equipo, pero igual sigue la largada de la serie. Si la serie está
 * pendiente espera; cuando largó, el reloj sale de `startedAt` (igual que en el celular del cronometrista).
 * Sin serie programada queda el cronómetro manual de siempre.
 */
function OrganizerTeamGate({
  competition,
  team,
  paths,
  now,
  onReload,
}: {
  competition: PublicCompetition;
  team: ViewTeam;
  paths: Paths;
  now: number;
  onReload: () => Promise<void> | void;
}) {
  const [heatInfo, setHeatInfo] = useState<HeatPayload | null>(null);
  // Largada para la que ya se recargaron los datos del equipo.
  const [freshFor, setFreshFor] = useState<number | null>(null);

  async function loadHeat() {
    try {
      setHeatInfo(await api.get<HeatPayload>(paths.heat!(team.id)));
    } catch {
      // Se reintenta en la próxima consulta; sin dato queda el cronómetro manual.
      setHeatInfo((current) => current ?? { scheduled: false, heat: null, serverNow: Date.now() });
    }
  }
  const refreshHeat = useThrottledCallback(loadHeat, 500);

  const { connected } = useRealtime({
    competitionId: competition.id,
    role: 'organizer',
    onMessage: (message) => {
      if (message.type === 'heat') refreshHeat();
    },
    onConnected: refreshHeat,
  });
  usePolling(refreshHeat, connected ? POLL_CONNECTED_MS : HEAT_POLL_MS);

  const scheduledHeat = heatInfo?.scheduled ? heatInfo.heat : null;
  const waiting = scheduledHeat?.status === 'PENDING';
  const startedAt = scheduledHeat && scheduledHeat.status !== 'PENDING' ? scheduledHeat.startedAt : null;

  // Al largar la serie se recargan los equipos: la vista pudo abrirse antes y traer pasadas viejas.
  useEffect(() => {
    if (startedAt === null) return;
    let cancelled = false;
    Promise.resolve(onReload()).finally(() => {
      if (!cancelled) setFreshFor(startedAt);
    });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [startedAt]);

  if (!heatInfo) return <Spinner label="Consultando la serie…" />;
  if (waiting && scheduledHeat) {
    return <WaitingForStart teamName={team.name} heat={scheduledHeat} liveConnected={connected} organizer />;
  }
  if (startedAt !== null && freshFor !== startedAt) return <Spinner label="Sincronizando con la largada…" />;

  return (
    <TeamStopwatch
      key={`${team.id}:${startedAt ?? 'manual'}`}
      mode="organizer"
      readOnly={false}
      competition={competition}
      team={team}
      paths={paths}
      now={now}
      schedule={startedAt !== null ? { startedAt } : undefined}
      onReordered={onReload}
      lane={scheduledHeat?.lane ?? team.schedule?.lane ?? null}
    />
  );
}

/* -------------------- Reserva del equipo (un cronometrista) ------------------ */

/**
 * Pide el equipo al entrar. Si está libre, queda reservado para esta persona y cronometra.
 * Si ya lo cronometra otra persona, muestra lo mismo en solo lectura (con opción de tomar el control).
 */
export function TeacherTeamGate({
  competition,
  team,
  paths,
  now,
  onReordered,
  compact = false,
  onExpand,
  sharedRealtime,
  round,
}: {
  /** Ronda de una competencia externa (largada grupal). */
  round?: RoundHooks;
  competition: PublicCompetition;
  team: ViewTeam;
  paths: Paths;
  now: number;
  onReordered: () => void;
  /** Tarjeta de carril (pantalla "Mis carriles"). Alternar con la vista completa no suelta la reserva. */
  compact?: boolean;
  onExpand?: () => void;
  /**
   * Pantalla con varios carriles: ella abre un solo WebSocket y avisa con `version` (sube con cada aviso)
   * para no abrir uno por carril.
   */
  sharedRealtime?: { connected: boolean; version: number };
}) {
  const [claim, setClaim] = useState<{ response: ClaimResponse; receivedAt: number } | null>(null);
  // Datos frescos del servidor al tomar el control; se descartan cuando la página recarga los equipos.
  const [freshTeam, setFreshTeam] = useState<ViewTeam | null>(null);
  const [claimError, setClaimError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  async function requestTeam(force: boolean) {
    setClaimError(null);
    try {
      const response = await api.post<ClaimResponse>(paths.claim!(team.id), { force });
      if (response.mode === 'write' && response.takenOver) {
        // Toma el control de un equipo en marcha: arranca con las pasadas más recientes del servidor.
        const fresh = await api.get<LivePayload>(paths.live!(team.id));
        setFreshTeam({ ...fresh.team, result: fresh.result as ViewTeam['result'] });
      }
      if (force && response.mode === 'readonly') {
        setNotice(
          `${response.holder.firstName} ${response.holder.lastName} sigue cronometrando. Solo se puede tomar el control si su celular dejó de responder; si hace falta, pedile al organizador que libere el equipo.`,
        );
      }
      setClaim({ response, receivedAt: Date.now() });
    } catch (err) {
      setClaimError(errorMessage(err));
    }
  }

  useEffect(() => {
    void requestTeam(false);
    // Se reserva una vez por equipo (el componente se remonta al cambiar de equipo).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** Otra persona tomó el equipo: se vuelve a pedir y queda en solo lectura. */
  function handleLostLock(message: string) {
    setNotice(message);
    setClaim(null);
    void requestTeam(false);
  }

  function takeControl(holder: string) {
    const confirmed = window.confirm(
      `${holder} está cronometrando este equipo. Solo podés tomar el control si su celular dejó de responder (más de 30 segundos sin señal). ¿Intentar tomar el control?`,
    );
    if (!confirmed) return;
    setNotice(null);
    setClaim(null);
    void requestTeam(true);
  }

  /* ------- Serie programada: esperar la largada y derivar el reloj de `startedAt` ------- */

  const isWrite = claim?.response.mode === 'write';
  // En una ronda, un equipo que cronometra otra persona avisa que está en solo lectura (no entra en la largada grupal).
  const claimMode = claim?.response.mode;
  useEffect(() => {
    if (claimMode === 'readonly') round?.onState(team.id, 'readonly');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [claimMode]);
  const [heatInfo, setHeatInfo] = useState<HeatPayload | null>(null);
  // Largada para la que ya se cargaron los datos frescos del servidor.
  const [freshFor, setFreshFor] = useState<number | null>(null);
  const wake = useWakeLock(isWrite);

  async function loadHeat() {
    if (!paths.heat) return;
    try {
      setHeatInfo(await api.get<HeatPayload>(paths.heat(team.id)));
    } catch {
      // Se reintenta en la próxima consulta.
    }
  }
  const refreshHeat = useThrottledCallback(loadHeat, 500);

  /** Aviso de que cambió quién cronometra: si ahora es otra persona, se pasa a solo lectura al instante. */
  async function checkHolder() {
    try {
      const live = await api.get<LivePayload>(paths.live!(team.id));
      if (live.holder && !live.holder.isMe) {
        handleLostLock(`Este equipo pasó a ser cronometrado por ${personName(live.holder)}. Quedaste en solo lectura.`);
      }
    } catch {
      // Sin señal: el latido siguiente lo detecta.
    }
  }

  const own = useRealtime({
    competitionId: competition.id,
    role: 'timekeeper',
    enabled: isWrite && !sharedRealtime,
    onMessage: (message) => {
      if (message.type === 'heat') refreshHeat();
      if (message.type === 'locks' && message.teamId === team.id) void checkHolder();
    },
    onConnected: refreshHeat,
  });
  const connected = sharedRealtime ? sharedRealtime.connected : own.connected;
  usePolling(refreshHeat, connected ? POLL_CONNECTED_MS : HEAT_POLL_MS, isWrite);

  // Con WebSocket compartido, cada aviso vuelve a consultar la serie y quién tiene el equipo.
  const sharedVersion = sharedRealtime?.version ?? 0;
  useEffect(() => {
    if (!sharedRealtime || sharedVersion === 0 || !isWrite) return;
    refreshHeat();
    void checkHolder();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sharedVersion]);

  const scheduledHeat = heatInfo?.scheduled ? heatInfo.heat : null;
  const waiting = isWrite && scheduledHeat?.status === 'PENDING';
  const startedAt =
    isWrite && scheduledHeat && scheduledHeat.status !== 'PENDING' ? scheduledHeat.startedAt : null;

  // Mientras espera la largada no hay pantalla de cronómetro: este celular sigue avisando que está activo.
  async function waitHeartbeat() {
    try {
      await api.post(paths.heartbeat!(team.id), { postaElapsedMs: null, legElapsedMs: null, closed: false });
    } catch (err) {
      if (err instanceof HttpError && err.status === 409) handleLostLock(errorMessage(err));
    }
  }
  usePolling(waitHeartbeat, HEARTBEAT_MS, waiting);
  useEffect(() => {
    if (!waiting) return;
    const wakeUp = () => {
      if (document.visibilityState === 'visible') void waitHeartbeat();
    };
    document.addEventListener('visibilitychange', wakeUp);
    window.addEventListener('online', wakeUp);
    return () => {
      document.removeEventListener('visibilitychange', wakeUp);
      window.removeEventListener('online', wakeUp);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [waiting]);

  // Al largar la serie se trae lo último del servidor (puede haber pasadas viejas en la vista cargada al entrar).
  useEffect(() => {
    if (startedAt === null) return;
    let cancelled = false;
    api
      .get<LivePayload>(paths.live!(team.id))
      .then((fresh) => {
        if (cancelled) return;
        setFreshTeam({ ...fresh.team, result: fresh.result as ViewTeam['result'] });
        setFreshFor(startedAt);
      })
      .catch(() => {
        if (!cancelled) setFreshFor(startedAt);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [startedAt]);

  if (claimError) {
    return (
      <div className="space-y-3">
        <Alert>{claimError}</Alert>
        <Button variant="secondary" onClick={() => void requestTeam(false)}>
          Reintentar
        </Button>
      </div>
    );
  }
  if (!claim) return <Spinner label="Reservando el equipo…" />;

  if (claim.response.mode === 'write') {
    if (!heatInfo) return <Spinner label="Consultando la serie…" />;
    if (waiting && scheduledHeat) {
      if (compact) {
        return (
          <div className="rounded-2xl bg-white p-3 ring-2 ring-brand-300">
            {notice && <Alert tone="amber">{notice}</Alert>}
            <div className="flex items-center gap-3">
              <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-brand-600 text-2xl font-extrabold text-white">
                {scheduledHeat.lane ?? '?'}
              </span>
              <div className="min-w-0">
                <p className="truncate text-lg font-bold text-slate-900">{team.name}</p>
                <p className="text-sm text-brand-700">
                  {scheduledHeat.name || (scheduledHeat.startTime ? `Serie ${scheduledHeat.startTime}` : `Serie ${scheduledHeat.order}`)}{' '}
                  · esperando la largada
                </p>
              </div>
            </div>
          </div>
        );
      }
      return (
        <>
          {notice && <Alert tone="amber">{notice}</Alert>}
          <WaitingForStart
            teamName={team.name}
            heat={scheduledHeat}
            liveConnected={connected}
            wakeSupported={wake.supported}
          />
        </>
      );
    }
    if (startedAt !== null && freshFor !== startedAt) return <Spinner label="Sincronizando con la largada…" />;
    const schedule: ScheduleInfo | undefined = startedAt !== null ? { startedAt } : undefined;
    return (
      <>
        {notice && <Alert tone="amber">{notice}</Alert>}
        {!wake.supported && !compact && (
          <Alert tone="amber">
            Este navegador no puede mantener la pantalla encendida: desactivá el bloqueo automático para no perder el
            equipo.
          </Alert>
        )}
        <TeamStopwatch
          key={`${team.id}:${startedAt ?? 'manual'}`}
          mode="teacher"
          readOnly={false}
          competition={competition}
          team={freshTeam ?? team}
          paths={paths}
          now={now}
          schedule={schedule}
          onReordered={() => {
            setFreshTeam(null);
            onReordered();
          }}
          adopt={
            !schedule && claim.response.takenOver
              ? { live: claim.response.live, liveAgeMs: claim.response.liveAgeMs, receivedAt: claim.receivedAt }
              : undefined
          }
          onLostLock={handleLostLock}
          compact={compact}
          lane={scheduledHeat?.lane ?? team.schedule?.lane ?? null}
          onExpand={onExpand}
          round={round}
        />
      </>
    );
  }

  return (
    <ReadOnlyTeam
      competition={competition}
      teamId={team.id}
      paths={paths}
      now={now}
      holder={claim.response.holder}
      notice={notice}
      onTakeControl={takeControl}
      onClaim={() => {
        setNotice(null);
        setClaim(null);
        void requestTeam(false);
      }}
    />
  );
}

/** Pantalla de espera: el equipo está en una serie que todavía no largó. Arranca solo cuando el organizador la inicia. */
function WaitingForStart({
  teamName,
  heat,
  liveConnected,
  wakeSupported = true,
  organizer = false,
}: {
  teamName: string;
  heat: NonNullable<HeatPayload['heat']>;
  liveConnected: boolean;
  wakeSupported?: boolean;
  /** Lo ve el organizador: la largada se da desde "En vivo". */
  organizer?: boolean;
}) {
  return (
    <Card className="ring-2 ring-brand-300">
      <div className="space-y-4 py-6 text-center">
        <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">{teamName}</p>
        <p className="text-3xl font-extrabold text-slate-900">
          {organizer ? 'Esta serie todavía no largó' : 'Esperando la largada del organizador'}
        </p>
        <div className="mx-auto inline-flex flex-col gap-1 rounded-2xl bg-brand-50 px-8 py-4">
          <p className="text-lg font-semibold text-brand-800">
            {heat.name || (heat.startTime ? `Serie ${heat.startTime}` : `Serie ${heat.order}`)}
          </p>
          <p className="text-5xl font-extrabold text-navy">{heat.lane ? `Carril ${heat.lane}` : 'Carril a sortear'}</p>
        </div>
        <p className="text-sm text-slate-500">
          {organizer
            ? 'Iniciá la serie desde la pestaña “En vivo”: el cronómetro de esta pantalla arranca solo y ahí marcás “Llegó” cada vez que termina un nadador.'
            : 'El cronómetro arranca solo cuando el organizador inicia la serie. Vos solo marcás “Llegó” cada vez que termina un nadador. Dejá esta pantalla abierta.'}
        </p>
        <p className={`text-xs font-medium ${liveConnected ? 'text-emerald-600' : 'text-amber-600'}`}>
          {liveConnected ? '● En vivo' : '● Conectando… (consultando cada pocos segundos)'}
        </p>
        {!wakeSupported && (
          <p className="text-xs text-amber-700">
            Este navegador no puede mantener la pantalla encendida: desactivá el bloqueo automático.
          </p>
        )}
      </div>
    </Card>
  );
}

/** Misma pantalla que ve quien cronometra, pero sin botones y alimentada por el servidor. */
function ReadOnlyTeam({
  competition,
  teamId,
  paths,
  now,
  holder,
  notice,
  onTakeControl,
  onClaim,
}: {
  competition: PublicCompetition;
  teamId: string;
  paths: Paths;
  now: number;
  holder: { firstName: string; lastName: string };
  notice: string | null;
  onTakeControl: (holderName: string) => void;
  onClaim: () => void;
}) {
  const [remote, setRemote] = useState<RemoteState | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    async function poll() {
      try {
        const payload = await api.get<LivePayload>(paths.live!(teamId));
        if (cancelled) return;
        setRemote({ payload, receivedAt: Date.now() });
        setError(null);
      } catch (err) {
        if (!cancelled) setError(errorMessage(err));
      }
    }
    void poll();
    const timer = setInterval(poll, LIVE_POLL_MS);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [paths, teamId]);

  const current = remote?.payload.holder ?? null;
  // Si el titular dejó el equipo (o su celular se quedó sin señal más de 60 s), se puede pasar a cronometrar.
  const free = remote !== null && current === null;
  const holderName = personName(current ?? holder);

  return (
    <div className="space-y-4">
      {notice && <Alert tone="amber">{notice}</Alert>}
      {free ? (
        <Alert tone="green">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span>Este equipo quedó libre.</span>
            <Button size="sm" onClick={onClaim}>
              Cronometrar yo
            </Button>
          </div>
        </Alert>
      ) : (
        <Alert tone="amber">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span>
              Este equipo ya está siendo cronometrado por <strong>{holderName}</strong>. Estás viendo sus tiempos en vivo,
              en solo lectura.
            </span>
            <Button size="sm" variant="secondary" onClick={() => onTakeControl(holderName)}>
              Tomar control
            </Button>
          </div>
        </Alert>
      )}
      {error && <Alert>{error}</Alert>}
      {!remote ? (
        <Spinner />
      ) : (
        <TeamStopwatch
          mode="teacher"
          readOnly
          competition={competition}
          team={{ ...remote.payload.team, result: null }}
          paths={paths}
          now={now}
          onReordered={() => undefined}
          remote={remote}
        />
      )}
    </div>
  );
}

/* ---------------------------- Cronometraje --------------------------------- */

/** Estado local de quien mira en solo lectura, armado con lo que publicó el cronometrista. */
function localFromRemote(remote: RemoteState): LocalState {
  const { payload, receivedAt } = remote;
  const live = payload.live;
  // Los relojes se publican como tiempos transcurridos: se anclan al reloj de este celular.
  const anchor = (elapsed: number | null | undefined) =>
    elapsed === null || elapsed === undefined ? null : receivedAt - elapsed - payload.liveAgeMs;
  return {
    ...EMPTY_LOCAL,
    legs: (payload.result?.legs ?? []).map((l) => ({
      legNumber: l.legNumber,
      swimmerDni: l.swimmerDni,
      distanceMeters: l.distanceMeters,
      timeMs: l.timeMs,
    })),
    extraMeters: payload.result?.extraMeters ?? 0,
    status: payload.result?.status ?? 'OK',
    postaStartedAt: anchor(live?.postaElapsedMs),
    legStartedAt: anchor(live?.legElapsedMs),
    // Sin cronometrista activo no hay latido: la posta cerrada se lee del resultado guardado.
    closed: live?.closed ?? payload.result?.closed ?? false,
    finishTimeMs: (live?.closed ?? payload.result?.closed) ? payload.result?.timeMs ?? null : null,
  };
}

function initialLocalState(
  competitionId: string,
  team: ViewTeam,
  adopt?: AdoptState,
  schedule?: ScheduleInfo,
): LocalState {
  const state = baseLocalState(competitionId, team, adopt, schedule);
  return schedule ? { ...state, heatStartedAt: schedule.startedAt } : state;
}

function baseLocalState(
  competitionId: string,
  team: ViewTeam,
  adopt?: AdoptState,
  schedule?: ScheduleInfo,
): LocalState {
  const serverLegs = team.result?.legs ?? [];
  // Tomó el control de un equipo que ya estaba corriendo: parte de lo del servidor y sigue el mismo reloj.
  if (adopt) {
    const anchor = (elapsed: number | null) =>
      elapsed === null ? null : adopt.receivedAt - elapsed - adopt.liveAgeMs;
    return {
      ...EMPTY_LOCAL,
      legs: serverLegs.map((l) => ({
        legNumber: l.legNumber,
        swimmerDni: l.swimmerDni,
        distanceMeters: l.distanceMeters,
        timeMs: l.timeMs,
      })),
      extraMeters: team.result?.extraMeters ?? 0,
      status: team.result?.status ?? 'OK',
      postaStartedAt: anchor(adopt.live.postaElapsedMs),
      legStartedAt: anchor(adopt.live.legElapsedMs),
      closed: adopt.live.closed,
      finishTimeMs: adopt.live.closed ? team.result?.timeMs ?? null : null,
    };
  }
  let stored = loadLocal(competitionId, team.id);
  // La posta ya se cerró (desde otro celular o desde el panel): el servidor manda sobre un guardado viejo sin cambios pendientes.
  if (stored && team.result?.closed && !stored.closed && !stored.pendingSync) stored = null;
  // En una serie programada, lo guardado vale solo si es de esta misma largada (si no, es de otra carrera).
  if (schedule && stored && stored.heatStartedAt !== schedule.startedAt) stored = null;
  // Si hay cambios locales sin enviar, o el celular tiene más pasadas que el servidor, gana el celular.
  if (stored && (stored.pendingSync || stored.legs.length >= serverLegs.length)) return stored;
  if (team.result && (serverLegs.length > 0 || team.result.closed)) {
    return {
      ...EMPTY_LOCAL,
      legs: serverLegs.map((l) => ({
        legNumber: l.legNumber,
        swimmerDni: l.swimmerDni,
        distanceMeters: l.distanceMeters,
        timeMs: l.timeMs,
      })),
      extraMeters: team.result.extraMeters,
      status: team.result.status,
      closed: Boolean(team.result.closed),
      finishTimeMs: team.result.closed ? team.result.timeMs : null,
    };
  }
  return stored ?? EMPTY_LOCAL;
}

function TeamStopwatch({
  mode,
  readOnly,
  competition,
  team,
  paths,
  now,
  onReordered,
  adopt,
  remote,
  schedule,
  onLostLock,
  compact = false,
  lane = null,
  onExpand,
  round,
}: {
  round?: RoundHooks;
  /** Vista de tarjeta (varios carriles a la vez). Cambiarla no reinicia el cronómetro ni la reserva. */
  compact?: boolean;
  lane?: number | null;
  onExpand?: () => void;
  mode: 'organizer' | 'teacher';
  /** Serie ya largada: el reloj arranca solo y se deriva de la hora de largada del servidor. */
  schedule?: ScheduleInfo;
  /** Solo lectura: muestra lo que publica otro cronometrista, sin botones ni envíos. */
  readOnly: boolean;
  competition: PublicCompetition;
  team: ViewTeam;
  paths: Paths;
  now: number;
  onReordered: () => void;
  /** Reloj heredado de quien cronometraba antes (al tomar el control). */
  adopt?: AdoptState;
  /** Estado publicado por el cronometrista titular (solo en modo lectura). */
  remote?: RemoteState;
  /** Otra persona tomó el equipo mientras este celular cronometraba. */
  onLostLock?: (message: string) => void;
}) {
  const members = useMemo(() => [...team.members].sort((a, b) => a.order - b.order), [team.members]);
  const size = members.length;
  const dniOrder = useMemo(() => members.map((m) => m.dni), [members]);
  const byDni = useMemo(() => new Map(members.map((m) => [m.dni, m])), [members]);
  const postaDurationMs = competition.postaDurationMinutes * 60_000;

  const [local, setLocal] = useState<LocalState>(() =>
    readOnly && remote ? localFromRemote(remote) : initialLocalState(competition.id, team, adopt, schedule),
  );
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [planillaMode, setPlanillaMode] = useState(false);
  const [closing, setClosing] = useState(false);
  const [closeExtra, setCloseExtra] = useState('0');
  const [closeStatus, setCloseStatus] = useState<ResultStatus>('OK');
  const [saving, setSaving] = useState(false);
  const [reordering, setReordering] = useState(false);

  const localRef = useRef(local);
  localRef.current = local;

  // En solo lectura, cada respuesta del servidor reemplaza el estado mostrado.
  useEffect(() => {
    if (!readOnly || !remote) return;
    const next = localFromRemote(remote);
    setLocal(next);
    localRef.current = next;
  }, [readOnly, remote]);

  /** Guarda en el celular y, si corresponde, envía al backend. */
  function commit(next: LocalState, sync: boolean) {
    if (readOnly) return;
    const toStore = sync ? { ...next, pendingSync: true } : next;
    setLocal(toStore);
    localRef.current = toStore;
    saveLocal(competition.id, team.id, toStore);
    if (sync) void pushToServer(toStore);
  }

  async function pushToServer(state: LocalState) {
    const sent = payloadKey(state);
    setSaving(true);
    try {
      await api.put(paths.legs(team.id), {
        legs: state.legs,
        extraMeters: state.extraMeters,
        status: state.status,
        finishTimeMs: state.finishTimeMs,
      });
      // Solo marcamos como enviado si nadie cambió el estado mientras tanto.
      if (payloadKey(localRef.current) === sent) {
        const synced = { ...localRef.current, pendingSync: false };
        setLocal(synced);
        localRef.current = synced;
        saveLocal(competition.id, team.id, synced);
      }
      setError(null);
    } catch (err) {
      if (err instanceof HttpError && err.status === 409 && onLostLock) {
        // Otra persona tomó el equipo: lo que quedaba pendiente acá ya no se envía.
        clearLocal(competition.id, team.id);
        onLostLock(errorMessage(err));
        return;
      }
      const pending = { ...localRef.current, pendingSync: true };
      setLocal(pending);
      localRef.current = pending;
      saveLocal(competition.id, team.id, pending);
      setError(`Sin conexión: los tiempos quedaron guardados en este celular y se reenviarán solos. (${errorMessage(err)})`);
    } finally {
      setSaving(false);
    }
  }

  // Reintenta el envío pendiente cada 10 segundos y al recuperar la conexión.
  useEffect(() => {
    if (readOnly) return;
    const retry = () => {
      if (localRef.current.pendingSync) void pushToServer(localRef.current);
    };
    const timer = setInterval(retry, 10_000);
    window.addEventListener('online', retry);
    return () => {
      clearInterval(timer);
      window.removeEventListener('online', retry);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Evita cerrar la pestaña con una pasada en curso o tiempos sin enviar.
  useEffect(() => {
    if (readOnly) return;
    const handler = (e: BeforeUnloadEvent) => {
      if (localRef.current.pendingSync || localRef.current.legStartedAt !== null) {
        e.preventDefault();
        e.returnValue = '';
      }
    };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, [readOnly]);

  /* --------------- Reserva del equipo: latidos y liberación --------------- */

  /** Avisa que sigue cronometrando y publica el reloj para quienes miran en solo lectura. */
  async function sendHeartbeat() {
    if (readOnly || !paths.heartbeat) return;
    const s = localRef.current;
    const ts = Date.now();
    const live: LiveTeamState = {
      postaElapsedMs: s.postaStartedAt ? Math.max(0, Math.round(Math.min(ts - s.postaStartedAt, postaDurationMs))) : null,
      legElapsedMs: s.legStartedAt ? Math.max(0, Math.round(ts - s.legStartedAt)) : null,
      closed: s.closed,
    };
    try {
      await api.post(paths.heartbeat(team.id), live);
    } catch (err) {
      if (err instanceof HttpError && err.status === 409 && onLostLock) {
        clearLocal(competition.id, team.id);
        onLostLock(errorMessage(err));
      }
      // Sin señal: se reintenta en el próximo latido. La reserva dura 60 s.
    }
  }
  const heartbeatRef = useRef(sendHeartbeat);
  heartbeatRef.current = sendHeartbeat;

  useEffect(() => {
    if (readOnly || !paths.heartbeat) return;
    const timer = setInterval(() => void heartbeatRef.current(), HEARTBEAT_MS);
    return () => clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [readOnly]);

  // Cada cambio del reloj (largada, llegada, pausa, cierre) se publica enseguida.
  useEffect(() => {
    void heartbeatRef.current();
  }, [local.legStartedAt, local.postaStartedAt, local.closed, local.legs.length]);

  // Al volver a la pantalla (el celular se había bloqueado) o recuperar la señal, avisa enseguida que sigue activo.
  useEffect(() => {
    if (readOnly || !paths.heartbeat) return;
    const wakeUp = () => {
      if (document.visibilityState === 'visible') void heartbeatRef.current();
    };
    document.addEventListener('visibilitychange', wakeUp);
    window.addEventListener('online', wakeUp);
    return () => {
      document.removeEventListener('visibilitychange', wakeUp);
      window.removeEventListener('online', wakeUp);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [readOnly]);

  /**
   * Serie programada: el reloj no depende de un botón. La posta arranca en la largada de la serie y cada pasada
   * empieza donde terminó la anterior (largada + suma de los tiempos ya cargados). Así quien entra tarde o toma
   * el control queda sincronizado con el servidor.
   */
  const clockOffset = serverClock.offset;
  useEffect(() => {
    if (!schedule || readOnly) return;
    const current = localRef.current;
    if (current.closed) return;
    const startLocal = serverClock.toLocal(schedule.startedAt);
    const clock = scheduledClock({
      heatStartedAt: startLocal,
      legs: current.legs,
      now: Date.now(),
      durationMs: postaDurationMs,
      closed: current.closed,
    });
    if (clock.timeUp || clock.legStartedAt === null) return;
    const off = (a: number | null, b: number) => a === null || Math.abs(a - b) > 30;
    if (off(current.postaStartedAt, clock.postaStartedAt) || off(current.legStartedAt, clock.legStartedAt)) {
      commit(
        {
          ...current,
          postaStartedAt: clock.postaStartedAt,
          legStartedAt: clock.legStartedAt,
          heatStartedAt: schedule.startedAt,
        },
        false,
      );
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [schedule?.startedAt, local.legs.length, local.legStartedAt, local.postaStartedAt, local.closed, clockOffset]);

  // Al salir de la pantalla se libera el equipo para que otra persona pueda cronometrarlo.
  useEffect(() => {
    if (readOnly || !paths.release) return;
    const release = () => void api.postKeepalive(paths.release!(team.id)).catch(() => undefined);
    window.addEventListener('pagehide', release);
    return () => {
      window.removeEventListener('pagehide', release);
      release();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [readOnly]);

  /* ----------------------------- Cálculos ----------------------------- */

  const completed = local.legs.length;
  const currentDni = swimmerForLeg(dniOrder, completed + 1);
  const currentMember = currentDni ? byDni.get(currentDni) ?? null : null;
  const nextDni = swimmerForLeg(dniOrder, completed + 2);
  const nextMember = nextDni ? byDni.get(nextDni) ?? null : null;
  const running = local.legStartedAt !== null;
  const legElapsed = running ? now - (local.legStartedAt as number) : 0;
  const postaElapsed = local.postaStartedAt ? Math.min(now - local.postaStartedAt, postaDurationMs) : 0;
  const postaRemaining = postaDurationMs - postaElapsed;
  const timeUp = Boolean(local.postaStartedAt) && postaRemaining <= 0 && !local.closed;
  const meters = totalDistance(local.legs, Number(local.extraMeters) || 0);
  const roundNumber = size > 0 ? roundForLeg(completed + 1, size) : 1;
  const locked = local.closed;
  const canReorder = completed === 0 && !running && !locked && !readOnly;
  const partialOptions = currentMember?.legMeters === 100 ? [0, 25, 50, 75, 100] : [0, 25, 50];

  // Al cumplirse el tiempo de la posta, detiene automáticamente el cronómetro y pide los metros finales.
  useEffect(() => {
    if (!timeUp || readOnly) return;
    if (localRef.current.legStartedAt !== null) {
      commit({ ...localRef.current, legStartedAt: null }, false);
    }
    setClosing(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [timeUp]);

  function startLeg(at: number = Date.now()) {
    if (!currentMember || locked || running || timeUp) return;
    setError(null);
    setMessage(null);
    commit({ ...local, legStartedAt: at, postaStartedAt: local.postaStartedAt ?? at }, false);
  }

  /** Equipo que todavía no largó: en una ronda, su botón de inicio larga a todos los equipos juntos. */
  const neverStarted = completed === 0 && !local.postaStartedAt && !running && !locked;
  const startAction = round && neverStarted ? round.onStartRequest : () => startLeg();

  // Informa a la pantalla de la ronda en qué estado está este equipo.
  const roundStateRef = useRef(round?.onState);
  roundStateRef.current = round?.onState;
  const myRoundState = teamRoundState({ closed: local.closed, started: !neverStarted && !local.closed });
  useEffect(() => {
    if (readOnly) return;
    roundStateRef.current?.(team.id, myRoundState);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [myRoundState, readOnly]);

  // Largada grupal: la señal trae la hora común. Solo responden los equipos que todavía no largaron.
  const seenSignal = useRef(round?.startSignal?.nonce ?? 0);
  useEffect(() => {
    const signal = round?.startSignal;
    if (!signal || signal.nonce === seenSignal.current) return;
    seenSignal.current = signal.nonce;
    const current = localRef.current;
    if (readOnly || current.closed || current.legStartedAt !== null || current.legs.length > 0 || current.postaStartedAt) return;
    if (!currentMember) return;
    commit({ ...current, legStartedAt: signal.at, postaStartedAt: signal.at }, false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [round?.startSignal?.nonce]);

  function finishLeg() {
    if (!running || !currentMember || local.legStartedAt === null || timeUp) return;
    const ts = Date.now();
    // Entero: en series programadas el inicio de la pasada sale del reloj del servidor y puede tener decimales.
    const timeMs = Math.max(0, Math.round(ts - local.legStartedAt));
    const leg: Leg = {
      legNumber: completed + 1,
      swimmerDni: currentMember.dni,
      distanceMeters: currentMember.legMeters,
      timeMs,
    };
    setMessage(
      `Pasada ${leg.legNumber}: ${currentMember.firstName} · ${formatStopwatch(timeMs)}${nextMember ? ` · Salió ${nextMember.firstName}` : ''}`,
    );
    // Relevo continuo: al llegar un nadador arranca automáticamente el siguiente.
    commit({ ...local, legs: [...local.legs, leg], legStartedAt: ts }, true);
  }

  function cancelLeg() {
    commit({ ...local, legStartedAt: null }, false);
  }

  function undoLeg() {
    // En una serie programada el reloj no se pausa: al deshacer, esa pasada se suma a la que está en curso.
    if ((running && !schedule) || local.legs.length === 0 || locked) return;
    if (!window.confirm('¿Borrar la última pasada registrada?')) return;
    commit({ ...local, legs: local.legs.slice(0, -1) }, true);
  }

  function closePosta() {
    const finishTimeMs = local.postaStartedAt
      ? Math.max(0, Math.round(Math.min(Date.now() - local.postaStartedAt, postaDurationMs)))
      : null;
    commit(
      {
        ...local,
        legStartedAt: null,
        extraMeters: Math.max(0, Math.round(Number(closeExtra) || 0)),
        status: closeStatus,
        closed: true,
        finishTimeMs,
      },
      true,
    );
    setClosing(false);
    setMessage('Posta cerrada y guardada.');
  }

  function reopenPosta() {
    if (!window.confirm('¿Reabrir la posta para seguir cargando pasadas?')) return;
    commit({ ...local, closed: false, finishTimeMs: null }, true);
  }

  async function moveMember(index: number, direction: -1 | 1) {
    const target = index + direction;
    if (target < 0 || target >= members.length) return;
    const dnis = [...dniOrder];
    [dnis[index], dnis[target]] = [dnis[target], dnis[index]];
    setReordering(true);
    setError(null);
    try {
      await api.put(paths.order(team.id), { dnis });
      onReordered();
    } catch (err) {
      if (err instanceof HttpError && err.status === 409 && onLostLock) {
        onLostLock(errorMessage(err));
        return;
      }
      setError(errorMessage(err));
    } finally {
      setReordering(false);
    }
  }

  /* ----------------------------- Planilla ----------------------------- */

  function updatePlanillaLeg(index: number, patch: Partial<Leg>) {
    const legs = local.legs.map((leg, i) => (i === index ? { ...leg, ...patch } : leg));
    commit({ ...local, legs }, false);
  }

  function addPlanillaLeg() {
    if (size === 0) return;
    const legNumber = local.legs.length + 1;
    const dni = swimmerForLeg(dniOrder, legNumber) ?? dniOrder[0];
    const member = byDni.get(dni);
    if (!member) return;
    commit(
      {
        ...local,
        legs: [...local.legs, { legNumber, swimmerDni: dni, distanceMeters: member.legMeters, timeMs: 0 }],
      },
      false,
    );
  }

  function removePlanillaLeg(index: number) {
    const legs = local.legs.filter((_, i) => i !== index).map((leg, i) => ({ ...leg, legNumber: i + 1 }));
    commit({ ...local, legs }, false);
  }

  function savePlanilla() {
    setError(null);
    const invalid = local.legs.find((leg) => leg.timeMs <= 0);
    if (invalid) {
      setError(`La pasada ${invalid.legNumber} no tiene tiempo cargado.`);
      return;
    }
    setMessage('Planilla guardada');
    commit({ ...local, legs: local.legs.map((leg, i) => ({ ...leg, legNumber: i + 1 })) }, true);
  }

  if (compact && !readOnly) {
    return (
      <div className="space-y-2">
        {error && <Alert>{error}</Alert>}
        <LaneCardView
          lane={lane}
          teamName={team.name}
          currentName={currentMember ? `${currentMember.firstName} ${currentMember.lastName}` : null}
          nextName={nextMember ? `${nextMember.firstName} ${nextMember.lastName}` : null}
          pasadaNumber={completed + 1}
          legMeters={currentMember?.legMeters ?? null}
          running={running}
          legElapsedMs={legElapsed}
          postaRemainingMs={local.postaStartedAt ? postaRemaining : null}
          meters={meters}
          legsCount={local.legs.length}
          closed={locked}
          timeUp={timeUp}
          scheduled={Boolean(schedule)}
          canUndo={local.legs.length > 0 && !locked && !(running && !schedule)}
          syncText={saving ? 'Guardando…' : local.pendingSync ? 'Pendiente de envío (sin conexión)' : 'Todo guardado'}
          pendingSync={local.pendingSync}
          onStart={startAction}
          onArrive={finishLeg}
          onUndo={undoLeg}
          onExpand={() => onExpand?.()}
        />
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {error && <Alert>{error}</Alert>}
      {message && <Alert tone="green">{message}</Alert>}
      {timeUp && (
        <Alert tone="rose">
          {readOnly
            ? '¡Tiempo de la posta cumplido! Quien cronometra está cerrando la posta.'
            : '¡Tiempo de la posta cumplido! El cronómetro se detuvo automáticamente. Indicá cuántos metros completó el último nadador para cerrar la posta.'}
        </Alert>
      )}

      {/* Reloj de la posta */}
      <Card>
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Tiempo de la posta</p>
            <p className={`font-mono text-5xl font-bold tabular-nums ${timeUp ? 'text-rose-600' : 'text-slate-900'}`}>
              {local.postaStartedAt ? formatStopwatch(Math.max(0, postaRemaining)) : formatStopwatch(postaDurationMs)}
            </p>
            <p className="text-xs text-slate-500">
              {local.postaStartedAt
                ? `Transcurrido ${formatStopwatch(postaElapsed)} de ${competition.postaDurationMinutes} min`
                : `Duración: ${competition.postaDurationMinutes} min (arranca con la primera pasada)`}
            </p>
          </div>
          <div className="text-right">
            <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Metros acumulados</p>
            <p className="text-3xl font-bold text-brand-700">{formatMeters(meters)}</p>
            <p className="text-xs text-slate-500">
              {local.legs.length} pasadas · vuelta {roundNumber}
            </p>
          </div>
        </div>
      </Card>

      {/* Pasada en curso (o cierre automático al cumplirse el tiempo) */}
      {!locked && timeUp && currentMember && !readOnly && (
        <Card className="ring-2 ring-rose-400">
          <div className="space-y-4">
            <div className="text-center">
              <p className="text-xs font-semibold uppercase tracking-wide text-rose-600">Tiempo cumplido · carrera detenida</p>
              <p className="mt-1 text-2xl font-extrabold text-slate-900">
                ¿Cuántos metros completó {currentMember.firstName} {currentMember.lastName}?
              </p>
              <p className="text-sm text-slate-500">Pasada de {currentMember.legMeters} m</p>
            </div>

            <div className="flex flex-wrap justify-center gap-2">
              {partialOptions.map((opt) => (
                <button
                  key={opt}
                  type="button"
                  onClick={() => setCloseExtra(String(opt))}
                  className={`rounded-xl px-5 py-3 text-lg font-bold ring-1 transition ${
                    Number(closeExtra) === opt
                      ? 'bg-brand-700 text-white ring-brand-700'
                      : 'bg-white text-slate-800 ring-slate-300 hover:bg-slate-50'
                  }`}
                >
                  {opt} m
                </button>
              ))}
            </div>

            <div className="grid gap-3 md:grid-cols-3">
              <Field label="Metros del último tramo">
                <Input type="number" min={0} max={currentMember.legMeters} value={closeExtra} onChange={(e) => setCloseExtra(e.target.value)} />
              </Field>
              <Field label="Estado">
                <Select value={closeStatus} onChange={(e) => setCloseStatus(e.target.value as ResultStatus)}>
                  <option value="OK">OK</option>
                  <option value="DSQ">Descalificado (DSQ)</option>
                  <option value="DNS">No largó (DNS)</option>
                </Select>
              </Field>
              <div className="flex items-end">
                <Button variant="danger" size="lg" className="w-full" onClick={closePosta}>
                  Confirmar y cerrar posta
                </Button>
              </div>
            </div>
          </div>
        </Card>
      )}

      {!locked && !timeUp && currentMember && (
        <Card className={running ? 'ring-2 ring-emerald-400' : ''}>
          <div className="space-y-4 text-center">
            <div>
              <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                {running ? 'Nadando ahora' : 'Sale ahora'} · pasada {completed + 1} · {currentMember.legMeters} m
              </p>
              <p className="text-3xl font-extrabold text-slate-900">
                {currentMember.firstName} {currentMember.lastName}
              </p>
              <p className="text-sm text-slate-500">
                Puesto de salida {currentMember.order} · {currentMember.age} años
              </p>
            </div>

            <p className={`font-mono text-6xl font-bold tabular-nums ${running ? 'text-emerald-600' : 'text-slate-300'}`}>
              {formatStopwatch(legElapsed)}
            </p>

            {readOnly ? null : running ? (
              <div className="grid grid-cols-1 gap-3 md:grid-cols-[1fr_auto]">
                <button
                  type="button"
                  onClick={finishLeg}
                  className="rounded-2xl bg-rose-600 py-6 text-2xl font-extrabold text-white shadow-lg active:scale-[0.99]"
                >
                  ✓ Llegó{nextMember ? ` · Sale ${nextMember.firstName}` : ''}
                </button>
                {schedule ? (
                  <Button variant="secondary" size="lg" onClick={undoLeg} disabled={local.legs.length === 0}>
                    Deshacer última
                  </Button>
                ) : (
                  <Button variant="secondary" size="lg" onClick={cancelLeg}>
                    Pausar
                  </Button>
                )}
              </div>
            ) : schedule ? (
              <p className="rounded-2xl bg-slate-100 py-6 text-lg font-semibold text-slate-600">
                Sincronizando con la largada de la serie…
              </p>
            ) : (
              <button
                type="button"
                onClick={startAction}
                className="w-full rounded-2xl bg-emerald-600 py-6 text-2xl font-extrabold text-white shadow-lg active:scale-[0.99]"
              >
                {completed === 0 ? '▶ Iniciar carrera' : '▶ Reanudar pasada'}
              </button>
            )}

            {nextMember && (
              <p className="text-sm text-slate-500">
                Siguiente en salir: <strong>{nextMember.firstName} {nextMember.lastName}</strong> ({nextMember.legMeters} m · vuelta {roundForLeg(completed + 2, size)})
              </p>
            )}
          </div>
        </Card>
      )}

      {locked && (
        <Alert tone="green">
          Posta cerrada · {formatMeters(meters)} · estado {local.status}.
          {mode === 'organizer' && !readOnly ? ' Podés reabrirla para corregir.' : ''}
        </Alert>
      )}

      {/* Orden de salida */}
      <Card
        title="Orden de salida"
        actions={
          !canReorder && !readOnly ? (
            <span className="text-xs text-slate-500">Se puede cambiar antes de largar la primera pasada</span>
          ) : undefined
        }
      >
        <ol className="space-y-2">
          {members.map((m, index) => {
            const done = local.legs.filter((l) => l.swimmerDni === m.dni).length;
            const isCurrent = m.dni === currentDni && !locked;
            return (
              <li
                key={m.dni}
                className={`flex items-center gap-3 rounded-xl p-3 ring-1 ${isCurrent ? 'bg-emerald-50 ring-emerald-300' : 'ring-slate-200'}`}
              >
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-slate-800 text-lg font-bold text-white">
                  {index + 1}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="truncate font-semibold">
                    {m.firstName} {m.lastName}
                  </p>
                  <p className="text-xs text-slate-500">
                    {m.legMeters} m por pasada · {m.age} años · pasadas hechas: {done}
                  </p>
                </div>
                {canReorder && (
                  <div className="flex gap-1">
                    <Button size="sm" variant="secondary" onClick={() => moveMember(index, -1)} disabled={index === 0 || reordering}>
                      ↑
                    </Button>
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => moveMember(index, 1)}
                      disabled={index === members.length - 1 || reordering}
                    >
                      ↓
                    </Button>
                  </div>
                )}
              </li>
            );
          })}
        </ol>
      </Card>

      {/* Pasadas registradas / planilla */}
      <Card
        title={planillaMode ? 'Planilla de pasadas' : 'Pasadas registradas'}
        actions={
          readOnly ? undefined : (
            <div className="flex gap-2">
              <Button size="sm" variant="secondary" onClick={() => setPlanillaMode((m) => !m)}>
                {planillaMode ? 'Ver resumen' : 'Editar planilla'}
              </Button>
              {!planillaMode && !locked && (
                <Button
                  size="sm"
                  variant="ghost"
                  className="text-rose-700"
                  onClick={undoLeg}
                  disabled={(running && !schedule) || local.legs.length === 0}
                >
                  Deshacer última
                </Button>
              )}
            </div>
          )
        }
      >
        {local.legs.length === 0 && (!planillaMode || readOnly) && <p className="text-sm text-slate-500">Todavía no hay pasadas registradas.</p>}

        {(!planillaMode || readOnly) && local.legs.length > 0 && (
          <ul className="divide-y divide-slate-100 font-mono text-sm">
            {local.legs.map((leg) => {
              const m = byDni.get(leg.swimmerDni);
              return (
                <li key={leg.legNumber} className="flex items-center justify-between py-2">
                  <span className="font-sans">
                    <strong>{leg.legNumber}.</strong> {m ? `${m.firstName} ${m.lastName}` : leg.swimmerDni} · {leg.distanceMeters} m
                  </span>
                  <span className="font-semibold">{formatSwimTime(leg.timeMs)}</span>
                </li>
              );
            })}
          </ul>
        )}

        {planillaMode && !readOnly && (
          <div className="space-y-3">
            <p className="text-xs text-slate-500">Corregí tiempos o nadadores a mano. Formato del tiempo: 28.45 o 1:05.20.</p>
            {local.legs.map((leg, index) => (
              <div key={index} className="grid grid-cols-2 items-end gap-2 rounded-lg border border-slate-100 p-2 sm:grid-cols-[2.5rem_1fr_5.5rem_8rem_auto] sm:border-0 sm:p-0">
                <span className="col-span-2 text-sm font-semibold sm:col-span-1 sm:pb-2">Pasada {index + 1}</span>
                <div className="col-span-2 sm:col-span-1">
                  <Field label="Nadador">
                    <Select value={leg.swimmerDni} onChange={(e) => updatePlanillaLeg(index, { swimmerDni: e.target.value })}>
                      {members.map((m) => (
                        <option key={m.dni} value={m.dni}>
                          {m.firstName} {m.lastName}
                        </option>
                      ))}
                    </Select>
                  </Field>
                </div>
                <Field label="Metros">
                  <Select
                    value={leg.distanceMeters}
                    onChange={(e) => updatePlanillaLeg(index, { distanceMeters: Number(e.target.value) as LegDistance })}
                  >
                    <option value={50}>50</option>
                    <option value={100}>100</option>
                  </Select>
                </Field>
                <Field label="Tiempo">
                  <PlanillaTimeInput value={leg.timeMs} onCommit={(ms) => updatePlanillaLeg(index, { timeMs: ms })} />
                </Field>
                <div className="col-span-2 flex justify-end sm:col-span-1">
                  <Button size="sm" variant="ghost" className="text-rose-700" onClick={() => removePlanillaLeg(index)}>
                    Quitar
                  </Button>
                </div>
              </div>
            ))}
            <div className="flex justify-between">
              <Button size="sm" variant="secondary" onClick={addPlanillaLeg}>
                + Agregar pasada
              </Button>
              <Button size="sm" onClick={savePlanilla} disabled={saving}>
                Guardar planilla
              </Button>
            </div>
          </div>
        )}
      </Card>

      {/* Cierre de la posta */}
      {!readOnly && (
      <Card title="Cierre de la posta">
        {!closing && !locked && (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm text-slate-600">
              Al sonar la chicharra, cerrá la posta. Si el último nadador cortó a mitad de pasada, cargá esos metros parciales.
            </p>
            <Button variant="danger" onClick={() => setClosing(true)} disabled={local.legs.length === 0 && !local.postaStartedAt}>
              Cerrar posta
            </Button>
          </div>
        )}
        {closing && (
          <div className="grid gap-3 md:grid-cols-3">
            <Field label="Metros parciales de la última pasada">
              <Input type="number" min={0} max={100} value={closeExtra} onChange={(e) => setCloseExtra(e.target.value)} />
            </Field>
            <Field label="Estado">
              <Select value={closeStatus} onChange={(e) => setCloseStatus(e.target.value as ResultStatus)}>
                <option value="OK">OK</option>
                <option value="DSQ">Descalificado (DSQ)</option>
                <option value="DNS">No largó (DNS)</option>
              </Select>
            </Field>
            <div className="flex items-end gap-2">
              <Button variant="secondary" onClick={() => setClosing(false)}>
                Cancelar
              </Button>
              <Button variant="danger" onClick={closePosta}>
                Confirmar cierre
              </Button>
            </div>
          </div>
        )}
        {locked && mode === 'organizer' && (
          <div className="flex justify-end">
            <Button variant="secondary" onClick={reopenPosta}>
              Reabrir posta
            </Button>
          </div>
        )}
      </Card>
      )}

      <p className="text-center text-xs text-slate-400">
        {readOnly
          ? 'Vista en vivo · se actualiza sola'
          : saving
            ? 'Guardando…'
            : local.pendingSync
              ? 'Pendiente de envío (sin conexión)'
              : 'Todo guardado'}
      </p>
    </div>
  );
}

/** Campo de tiempo de la planilla: se confirma al salir del campo. */
function PlanillaTimeInput({ value, onCommit }: { value: number; onCommit: (ms: number) => void }) {
  const [text, setText] = useState(value ? formatSwimTime(value) : '');
  useEffect(() => {
    setText(value ? formatSwimTime(value) : '');
  }, [value]);
  return (
    <Input
      className="font-mono"
      value={text}
      placeholder="00.00"
      onChange={(e) => setText(e.target.value)}
      onBlur={() => {
        const ms = parseSwimTime(text);
        if (ms !== null && ms > 0) onCommit(ms);
        else setText(value ? formatSwimTime(value) : '');
      }}
    />
  );
}
