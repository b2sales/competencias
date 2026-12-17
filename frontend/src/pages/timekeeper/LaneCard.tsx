import { formatStopwatch } from '@competencias/shared';
import { Button } from '../../components/ui';
import { formatMeters } from '../../format';

/** Con menos de esto desde la última llegada el botón no responde: evita doble toque por error. */
export const MIN_LEG_MS_FOR_ARRIVAL = 2_000;

export interface LaneCardProps {
  lane: number | null;
  teamName: string;
  /** Nadador que está en el agua (o sale ahora) y el que sigue. */
  currentName: string | null;
  nextName: string | null;
  pasadaNumber: number;
  legMeters: number | null;
  running: boolean;
  legElapsedMs: number;
  postaRemainingMs: number | null;
  meters: number;
  legsCount: number;
  closed: boolean;
  timeUp: boolean;
  /** Serie programada: el reloj arranca solo con la largada (no hay botón de inicio). */
  scheduled: boolean;
  canUndo: boolean;
  syncText: string;
  pendingSync: boolean;
  onStart: () => void;
  onArrive: () => void;
  onUndo: () => void;
  onExpand: () => void;
}

/**
 * Tarjeta compacta de un carril para quien cronometra varios a la vez:
 * quién nada, el reloj de la pasada y un botón grande "Llegó".
 */
export function LaneCardView(props: LaneCardProps) {
  const {
    lane,
    teamName,
    currentName,
    nextName,
    pasadaNumber,
    legMeters,
    running,
    legElapsedMs,
    postaRemainingMs,
    meters,
    legsCount,
    closed,
    timeUp,
    scheduled,
    canUndo,
    syncText,
    pendingSync,
  } = props;
  const tooSoon = running && legElapsedMs < MIN_LEG_MS_FOR_ARRIVAL;

  function arrive() {
    if (tooSoon) return;
    try {
      navigator.vibrate?.(60);
    } catch {
      // Sin vibración: no pasa nada.
    }
    props.onArrive();
  }

  return (
    <div
      className={`rounded-2xl bg-white p-3 shadow-sm ring-2 ${
        closed ? 'ring-slate-200' : timeUp ? 'ring-rose-400' : running ? 'ring-emerald-400' : 'ring-slate-200'
      }`}
    >
      <div className="flex items-center gap-3">
        <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-brand-600 text-2xl font-extrabold text-white">
          {lane ?? '?'}
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-lg font-bold text-slate-900">{teamName}</p>
          <p className="truncate text-xs text-slate-500">
            {formatMeters(meters)} · {legsCount} pasadas
            {postaRemainingMs !== null && !closed ? ` · quedan ${formatStopwatch(Math.max(0, postaRemainingMs)).replace(/\.\d\d$/, '')}` : ''}
          </p>
        </div>
        <Button size="sm" variant="secondary" onClick={props.onExpand}>
          Detalle
        </Button>
      </div>

      {closed ? (
        <p className="mt-3 rounded-xl bg-emerald-50 py-3 text-center text-sm font-semibold text-emerald-800">
          Posta cerrada · {formatMeters(meters)}
        </p>
      ) : timeUp ? (
        <div className="mt-3 space-y-2 text-center">
          <p className="text-sm font-semibold text-rose-700">Tiempo cumplido: falta cargar los metros del último nadador.</p>
          <Button variant="danger" className="w-full" onClick={props.onExpand}>
            Cerrar posta
          </Button>
        </div>
      ) : (
        <div className="mt-3 space-y-2">
          <div className="flex items-end justify-between gap-3">
            <div className="min-w-0">
              <p className="text-xs uppercase tracking-wide text-slate-500">
                {running ? 'Nada' : 'Sale'} · pasada {pasadaNumber}
                {legMeters ? ` · ${legMeters} m` : ''}
              </p>
              <p className="truncate text-xl font-extrabold text-slate-900">{currentName ?? '—'}</p>
              {nextName && <p className="truncate text-xs text-slate-500">Sigue: {nextName}</p>}
            </div>
            <p className={`font-mono text-4xl font-bold tabular-nums ${running ? 'text-emerald-600' : 'text-slate-300'}`}>
              {formatStopwatch(legElapsedMs)}
            </p>
          </div>

          {running ? (
            <div className="grid grid-cols-[1fr_auto] gap-2">
              <button
                type="button"
                onClick={arrive}
                disabled={tooSoon}
                className="rounded-2xl bg-rose-600 py-5 text-2xl font-extrabold text-white shadow-lg active:scale-[0.99] disabled:opacity-50"
              >
                ✓ Llegó
              </button>
              <Button variant="secondary" onClick={props.onUndo} disabled={!canUndo}>
                Deshacer
              </Button>
            </div>
          ) : scheduled ? (
            <p className="rounded-xl bg-slate-100 py-4 text-center text-sm font-semibold text-slate-600">
              Sincronizando con la largada de la serie…
            </p>
          ) : (
            <button
              type="button"
              onClick={props.onStart}
              className="w-full rounded-2xl bg-emerald-600 py-5 text-2xl font-extrabold text-white shadow-lg active:scale-[0.99]"
            >
              {legsCount === 0 ? '▶ Iniciar carrera' : '▶ Reanudar pasada'}
            </button>
          )}
        </div>
      )}

      <p className={`mt-2 text-center text-xs ${pendingSync ? 'text-amber-600' : 'text-slate-400'}`}>{syncText}</p>
    </div>
  );
}
