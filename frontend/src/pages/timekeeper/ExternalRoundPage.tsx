import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useParams } from 'react-router-dom';
import { roundPhase, teamsToStart, type TeamRoundState } from '@competencias/shared';
import { api, errorMessage } from '../../api';
import { Alert, Badge, Button, Card, Spinner } from '../../components/ui';
import { SessionBanner } from '../../components/SessionBanner';
import { usePolling, useThrottledCallback, useWakeLock } from '../../hooks';
import { useRealtime } from '../../realtime';
import { getTeacherSession } from '../../session';
import { TeacherTeamGate, teacherPaths, type RoundHooks } from './StopwatchPage';
import { personName, type TeamLockInfo, type ViewPayload } from './types';

const LOCKS_POLL_MS = 5_000;
const VIEW_POLL_MS = 30_000;

interface StoredRound {
  teamIds: string[];
  confirmed: boolean;
}

const storageKey = (competitionId: string, sessionId: string) => `competencias.ronda.${competitionId}.${sessionId}`;

function readRound(key: string): StoredRound {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return { teamIds: [], confirmed: false };
    const parsed = JSON.parse(raw) as Partial<StoredRound>;
    return {
      teamIds: Array.isArray(parsed.teamIds) ? parsed.teamIds.filter((id) => typeof id === 'string') : [],
      confirmed: Boolean(parsed.confirmed),
    };
  } catch {
    return { teamIds: [], confirmed: false };
  }
}

/**
 * Competencia externa: el cronometrista elige uno o más equipos y los cronometra juntos. Un solo "Iniciar carrera"
 * larga a todos a la vez; cuando todos cierran, elige otros equipos. Cada equipo sigue teniendo su propia reserva,
 * su reloj y su guardado, igual que cronometrarlo por separado.
 */
export function ExternalRoundPage() {
  const { id = '' } = useParams();
  const session = getTeacherSession();
  const sessionId = session?.sessionId ?? '';
  const paths = useMemo(() => teacherPaths(id), [id]);
  const key = storageKey(id, sessionId);

  const [view, setView] = useState<ViewPayload | null>(null);
  const [locks, setLocks] = useState<TeamLockInfo[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [expanded, setExpanded] = useState<string | null>(null);
  const [version, setVersion] = useState(0);
  const [round, setRound] = useState<StoredRound>(() => readRound(key));
  const [states, setStates] = useState<Record<string, TeamRoundState | undefined>>({});
  const [startSignal, setStartSignal] = useState<{ nonce: number; at: number } | null>(null);
  const wake = useWakeLock(round.confirmed);

  useEffect(() => {
    localStorage.setItem(key, JSON.stringify(round));
  }, [key, round]);

  const loadView = useCallback(async () => {
    try {
      const data = await api.get<ViewPayload>(paths.view);
      setView(data);
      setLocks(data.locks);
      setError(null);
    } catch (err) {
      setError(errorMessage(err));
    }
  }, [paths.view]);

  const loadLocks = useCallback(async () => {
    try {
      const data = await api.get<{ locks: TeamLockInfo[] }>(paths.locks);
      setLocks(data.locks);
    } catch {
      // Se conserva lo último que se mostró.
    }
  }, [paths.locks]);

  const refreshView = useThrottledCallback(loadView, 1000);
  const refreshLocks = useThrottledCallback(loadLocks, 1000);

  const { connected } = useRealtime({
    competitionId: id,
    role: 'timekeeper',
    onMessage: (message) => {
      setVersion((v) => v + 1);
      if (message.type === 'locks') refreshLocks();
    },
    onConnected: refreshView,
  });
  usePolling(refreshLocks, LOCKS_POLL_MS);
  usePolling(refreshView, VIEW_POLL_MS);

  useEffect(() => {
    void loadView();
  }, [loadView]);

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 100);
    return () => clearInterval(timer);
  }, []);

  const teams = view?.teams ?? [];
  const teamIds = useMemo(() => {
    // Solo equipos que existen (puede haberse borrado alguno desde que se guardó la selección).
    const known = new Set(teams.map((t) => t.id));
    return view ? round.teamIds.filter((teamId) => known.has(teamId)) : round.teamIds;
  }, [round.teamIds, teams, view]);

  const phase = roundPhase({ confirmed: round.confirmed, teamIds, states });
  const lockByTeam = useMemo(() => new Map(locks.map((l) => [l.teamId, l])), [locks]);

  // Estados que informan las tarjetas. Se descartan los de equipos que ya no están en la ronda.
  const onState = useCallback((teamId: string, state: TeamRoundState) => {
    setStates((current) => (current[teamId] === state ? current : { ...current, [teamId]: state }));
  }, []);

  const statesRef = useRef(states);
  statesRef.current = states;
  const teamIdsRef = useRef(teamIds);
  teamIdsRef.current = teamIds;

  const startRound = useCallback(() => {
    // Una sola hora para todos los equipos de la ronda.
    if (teamsToStart(teamIdsRef.current, statesRef.current).length === 0) return;
    setStartSignal((current) => ({ nonce: (current?.nonce ?? 0) + 1, at: Date.now() }));
  }, []);

  const hooks: RoundHooks = useMemo(
    () => ({ startSignal, onStartRequest: startRound, onState }),
    [startSignal, startRound, onState],
  );

  function toggle(teamId: string) {
    setRound((current) => ({
      ...current,
      teamIds: current.teamIds.includes(teamId) ? current.teamIds.filter((t) => t !== teamId) : [...current.teamIds, teamId],
    }));
  }

  function confirmSelection() {
    setStates({});
    setStartSignal(null);
    setExpanded(null);
    setRound((current) => ({ ...current, confirmed: true }));
  }

  /** Vuelve al selector. Al desmontarse, las tarjetas sueltan la reserva de sus equipos. */
  function backToChoosing(clear: boolean) {
    setExpanded(null);
    setStates({});
    setStartSignal(null);
    setRound((current) => ({ teamIds: clear ? [] : current.teamIds, confirmed: false }));
    // Los equipos recién cerrados se marcan como "Ya cronometrado" en el selector.
    void loadView();
  }

  function endRoundAnyway() {
    const open = teamIds.filter((teamId) => states[teamId] === 'running').length;
    const confirmed = window.confirm(
      `Quedan ${open} equipo${open === 1 ? '' : 's'} sin cerrar. Lo que ya cargaste se guarda, pero dejás de cronometrarlos. ¿Terminar la ronda?`,
    );
    if (confirmed) backToChoosing(true);
  }

  const chosen = teamIds.map((teamId) => teams.find((t) => t.id === teamId)).filter((t) => Boolean(t));
  const toStart = teamsToStart(teamIds, states).length;

  return (
    <div className="mx-auto max-w-xl space-y-3 p-3">
      <p className="truncate text-center text-sm text-slate-500">{view?.competition.name ?? ''}</p>
      <SessionBanner />
      {error && <Alert>{error}</Alert>}
      {!view && !error && <Spinner />}

      {view && phase === 'choosing' && (
        <>
          <div>
            <h1 className="text-lg font-bold text-slate-900">¿Qué equipos vas a cronometrar?</h1>
            <p className="text-sm text-slate-500">
              Elegí uno o más. Cuando largues, arrancan todos juntos. Al terminar la ronda elegís otros.
            </p>
          </div>
          {teams.length === 0 && <Alert tone="amber">Todavía no hay equipos armados para esta competencia.</Alert>}
          <ul className="space-y-2">
            {teams.map((team) => {
              const lock = lockByTeam.get(team.id);
              const mine = Boolean(lock) && lock?.sessionId === sessionId;
              const busy = Boolean(lock) && !mine;
              const checked = round.teamIds.includes(team.id);
              const done = Boolean(team.result?.closed);
              return (
                <li key={team.id}>
                  <label
                    className={`flex items-center gap-3 rounded-2xl bg-white p-3 shadow-sm ring-2 ${
                      checked ? 'ring-brand-500' : 'ring-slate-200'
                    } ${busy ? 'opacity-60' : 'cursor-pointer'}`}
                  >
                    <input
                      type="checkbox"
                      className="h-6 w-6"
                      checked={checked}
                      disabled={busy}
                      onChange={() => toggle(team.id)}
                    />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-semibold text-slate-900">{team.name}</span>
                      <span className="block text-xs text-slate-500">
                        {team.members.length} integrantes
                        {team.ageCategoryName ? ` · ${team.ageCategoryName}` : ''}
                      </span>
                      {busy && lock && <span className="block text-xs text-amber-700">Lo cronometra {personName(lock)}</span>}
                    </span>
                    {done && <Badge tone="green">Ya cronometrado</Badge>}
                  </label>
                </li>
              );
            })}
          </ul>
          <div className="sticky bottom-3">
            <Button size="lg" className="w-full shadow-lg" disabled={round.teamIds.length === 0} onClick={confirmSelection}>
              {round.teamIds.length === 0
                ? 'Elegí al menos un equipo'
                : `Cronometrar ${round.teamIds.length} equipo${round.teamIds.length === 1 ? '' : 's'}`}
            </Button>
          </div>
        </>
      )}

      {view && phase !== 'choosing' && (
        <>
          <div className="flex items-center justify-between">
            <h1 className="text-lg font-bold text-slate-900">
              Ronda · {chosen.length} equipo{chosen.length === 1 ? '' : 's'}
            </h1>
            <span className={`text-xs font-medium ${connected ? 'text-emerald-600' : 'text-amber-600'}`}>
              {connected ? '● En vivo' : '● Actualizando…'}
            </span>
          </div>
          {!wake.supported && (
            <Alert tone="amber">
              Este navegador no puede mantener la pantalla encendida: desactivá el bloqueo automático para no perder los equipos.
            </Alert>
          )}

          {phase === 'loading' && <p className="text-center text-sm text-slate-500">Reservando los equipos…</p>}

          {phase === 'ready' && (
            <Card className="space-y-3 ring-2 ring-emerald-300">
              <Button size="lg" className="w-full py-6 text-xl" disabled={toStart === 0} onClick={startRound}>
                {toStart === 0
                  ? 'Ningún equipo para largar'
                  : `▶ Iniciar carrera (${toStart} equipo${toStart === 1 ? '' : 's'})`}
              </Button>
              <p className="text-center text-xs text-slate-500">
                Largan todos con la misma hora. Los equipos que cronometra otra persona no arrancan.
              </p>
              <Button variant="secondary" className="w-full" onClick={() => backToChoosing(false)}>
                Cambiar equipos
              </Button>
            </Card>
          )}

          {phase === 'running' && (
            <div className="flex justify-end">
              <Button variant="ghost" size="sm" className="text-rose-700" onClick={endRoundAnyway}>
                Terminar ronda sin cerrar todos
              </Button>
            </div>
          )}

          {phase === 'finished' && (
            <Card className="space-y-3 bg-emerald-50 ring-2 ring-emerald-300">
              <p className="text-center text-lg font-bold text-emerald-900">Ronda terminada</p>
              <p className="text-center text-sm text-emerald-800">Todas las postas están cerradas y guardadas.</p>
              <Button size="lg" className="w-full" onClick={() => backToChoosing(true)}>
                Elegir otros equipos
              </Button>
            </Card>
          )}

          {expanded && (
            <Button variant="secondary" className="w-full" onClick={() => setExpanded(null)}>
              ← Volver a todos los equipos
            </Button>
          )}
          {chosen.map((team) =>
            team ? (
              // Las tarjetas ocultas siguen montadas: así mantienen su reserva y su reloj mientras se mira un detalle.
              <div key={team.id} className={expanded && expanded !== team.id ? 'hidden' : ''}>
                <TeacherTeamGate
                  competition={view.competition}
                  team={team}
                  paths={paths}
                  now={now}
                  onReordered={() => void loadView()}
                  compact={expanded !== team.id}
                  onExpand={() => setExpanded(team.id)}
                  sharedRealtime={{ connected, version }}
                  round={hooks}
                />
              </div>
            ) : null,
          )}
        </>
      )}
    </div>
  );
}
