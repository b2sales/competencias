import { useCallback, useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { formatStopwatch, sortByLane, type LiveBoard } from '@competencias/shared';
import { api, errorMessage } from '../../api';
import { formatMeters, heatTitle } from '../../format';
import { usePolling, useThrottledCallback, useWakeLock } from '../../hooks';
import { POLL_CONNECTED_MS, POLL_DISCONNECTED_MS, useRealtime } from '../../realtime';
import { serverClock } from '../../serverClock';

/** Si pasa este tiempo sin respuesta del servidor se avisa en rojo: los datos en pantalla pueden estar viejos. */
const STALE_DATA_MS = 15_000;

/**
 * Pantalla para el público (se abre en otra ventana y se manda a un monitor):
 * cronómetro enorme en cuenta regresiva y, abajo, los equipos de la serie con los metros nadados en vivo.
 */
export function ScreenPage() {
  const { id = '' } = useParams();
  const [board, setBoard] = useState<LiveBoard | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [lastOkAt, setLastOkAt] = useState<number>(() => Date.now());
  const [wallNow, setWallNow] = useState(() => Date.now());
  const [now, setNow] = useState(() => serverClock.now());
  const [isFullscreen, setFullscreen] = useState(false);
  const wake = useWakeLock(true);

  const load = useCallback(async () => {
    try {
      const data = await api.get<LiveBoard>(`/api/competitions/${id}/live-board`);
      setBoard(data);
      setError(null);
      setLastOkAt(Date.now());
    } catch (err) {
      setError(errorMessage(err));
    }
  }, [id]);

  const refresh = useThrottledCallback(load, 1000);
  const { connected } = useRealtime({
    competitionId: id,
    role: 'organizer',
    onMessage: () => refresh(),
    onConnected: refresh,
  });
  usePolling(refresh, connected ? POLL_CONNECTED_MS : POLL_DISCONNECTED_MS);

  useEffect(() => {
    const timer = setInterval(() => {
      setNow(serverClock.now());
      setWallNow(Date.now());
    }, 100);
    return () => clearInterval(timer);
  }, []);

  const toggleFullscreen = useCallback(() => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void document.documentElement.requestFullscreen?.();
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'f' || event.key === 'F') toggleFullscreen();
    };
    const onChange = () => setFullscreen(Boolean(document.fullscreenElement));
    window.addEventListener('keydown', onKey);
    document.addEventListener('fullscreenchange', onChange);
    return () => {
      window.removeEventListener('keydown', onKey);
      document.removeEventListener('fullscreenchange', onChange);
    };
  }, [toggleFullscreen]);

  if (!board) {
    return (
      <div className="flex h-screen items-center justify-center bg-slate-950 text-2xl text-slate-300">
        {error ?? 'Cargando…'}
      </div>
    );
  }

  const { heats } = board;
  const teamById = new Map(board.teams.map((t) => [t.teamId, t]));
  const running = heats.find((h) => h.status === 'RUNNING') ?? null;
  const next = heats.find((h) => h.status === 'PENDING' && h.lanes.length > 0) ?? null;
  const shownHeat = running ?? next ?? null;
  const durationMs = board.competition.postaDurationMinutes * 60_000;
  const indexOf = (heat: { id: string }) => heats.findIndex((h) => h.id === heat.id);

  const elapsed = running?.startedAt ? Math.max(0, now - running.startedAt) : 0;
  const remaining = Math.max(0, durationMs - elapsed);
  const timeUp = Boolean(running) && remaining <= 0;
  const stale = wallNow - lastOkAt > STALE_DATA_MS;
  const allFinished = heats.length > 0 && heats.every((h) => h.status === 'FINISHED');

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-slate-950 text-white">
      {stale && (
        <div className="bg-rose-600 px-4 py-2 text-center text-lg font-semibold">
          Sin conexión con el servidor desde hace {Math.round((wallNow - lastOkAt) / 1000)} s: los datos pueden estar
          desactualizados. {error}
        </div>
      )}

      <header className="flex items-center justify-between gap-4 px-8 pt-5">
        <div className="min-w-0">
          <p className="truncate text-2xl font-semibold text-slate-300">{board.competition.name}</p>
          <p className="truncate text-4xl font-extrabold">
            {running
              ? heatTitle(running, indexOf(running))
              : next
                ? `Próxima: ${heatTitle(next, indexOf(next))}`
                : allFinished
                  ? 'Competencia finalizada'
                  : 'Posta americana'}
          </p>
        </div>
        <button
          type="button"
          onClick={toggleFullscreen}
          className="no-print shrink-0 rounded-lg px-3 py-2 text-sm text-slate-500 ring-1 ring-slate-700 hover:text-white"
          title="Pantalla completa (tecla F)"
        >
          {isFullscreen ? 'Salir de pantalla completa' : 'Pantalla completa (F)'}
        </button>
      </header>

      {/* Cronómetro */}
      <section className="flex flex-1 flex-col items-center justify-center px-8">
        {running ? (
          <>
            <p className="text-3xl font-semibold uppercase tracking-widest text-slate-400">
              {timeUp ? 'Tiempo cumplido' : 'Tiempo restante'}
            </p>
            <p
              className={`font-mono font-extrabold leading-none tabular-nums ${
                timeUp ? 'text-rose-500' : remaining < 60_000 ? 'text-amber-400' : 'text-white'
              }`}
              style={{ fontSize: 'min(24vw, 42vh)' }}
            >
              {formatStopwatch(remaining).replace(/\.\d\d$/, '')}
            </p>
            <p className="mt-2 font-mono text-3xl text-slate-400">
              Transcurrido {formatStopwatch(Math.min(elapsed, durationMs))}
            </p>
          </>
        ) : next ? (
          <>
            <p className="text-3xl font-semibold uppercase tracking-widest text-slate-400">Próxima serie</p>
            <p className="font-mono text-[18vh] font-extrabold leading-none">{next.startTime ?? '--:--'}</p>
            <p className="mt-3 text-3xl text-slate-300">
              {next.lanes.length} equipos · {board.competition.postaDurationMinutes} minutos
            </p>
          </>
        ) : (
          <p className="text-[10vh] font-extrabold text-slate-300">{allFinished ? '¡Gracias por participar!' : 'Esperando…'}</p>
        )}
      </section>

      {/* Equipos de la serie, abajo */}
      {shownHeat && (
        <section
          className="grid gap-3 px-6 pb-6"
          style={{ gridTemplateColumns: `repeat(${Math.max(1, shownHeat.lanes.length)}, minmax(0, 1fr))` }}
        >
          {sortByLane(shownHeat.lanes).map((entry) => {
            const team = teamById.get(entry.teamId);
            if (!team) return null;
            return (
              <div key={entry.teamId} className="flex min-w-0 flex-col rounded-2xl bg-slate-800 p-4 ring-1 ring-slate-700">
                <div className="flex items-center gap-3">
                  <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-brand-600 text-3xl font-extrabold">
                    {entry.lane ?? '?'}
                  </span>
                  <p className="min-w-0 truncate text-2xl font-bold">{team.name}</p>
                </div>
                <p className="mt-3 font-mono font-extrabold tabular-nums text-emerald-400" style={{ fontSize: 'min(6vw, 9vh)' }}>
                  {running ? formatMeters(team.distanceMeters) : '—'}
                </p>
                <p className="truncate text-lg text-slate-400">
                  {team.ageCategoryName ?? ''}
                  {running && team.position ? ` · ${team.position}° ${team.officialPosition ? 'oficial' : 'en su categoría'}` : ''}
                </p>
              </div>
            );
          })}
        </section>
      )}

      {!wake.supported && !isFullscreen && (
        <p className="px-6 pb-2 text-center text-xs text-slate-600">
          Este navegador no puede evitar que se apague la pantalla: desactivá el ahorro de energía del equipo.
        </p>
      )}
    </div>
  );
}
