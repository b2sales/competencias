import { useEffect, useState } from 'react';
import { formatSwimTime, type MeLiveCompetition } from '@competencias/shared';
import { Badge, Card } from '../../components/ui';
import { formatDate, formatMeters } from '../../format';
import { LiveLegList } from '../../components/LiveLegList';
import { serverClock } from '../../serverClock';

/** mm:ss (o h:mm:ss) para la cuenta regresiva. */
function countdown(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const mm = h > 0 ? m.toString().padStart(2, '0') : m.toString();
  return `${h > 0 ? `${h}:` : ''}${mm}:${s.toString().padStart(2, '0')}`;
}

function useNow(active: boolean): number {
  const [now, setNow] = useState(() => serverClock.now());
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => setNow(serverClock.now()), 500);
    return () => clearInterval(timer);
  }, [active]);
  return now;
}

/** Tarjeta "En vivo" del día de la competencia: serie, carril, cuenta regresiva y metros del equipo. */
export function LiveCard({ live, connected }: { live: MeLiveCompetition; connected: boolean }) {
  const { heat, board, team } = live;
  const running = heat?.status === 'RUNNING' && heat.startedAt !== null;
  const now = useNow(running);

  const header = (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div>
        <p className="text-xs font-semibold uppercase tracking-wide text-brand-700">Hoy · {formatDate(live.date)}</p>
        <h2 className="text-lg font-bold text-slate-900">{live.name}</h2>
      </div>
      {live.tracked && (
        <span className={`text-xs font-medium ${connected ? 'text-emerald-600' : 'text-amber-600'}`}>
          {connected ? '● En vivo' : '● Actualizando…'}
        </span>
      )}
    </div>
  );

  if (!live.tracked) {
    return (
      <Card className="ring-2 ring-brand-300">
        {header}
        <p className="mt-3 text-sm text-slate-600">
          {live.type === 'POSTA_AMERICANA'
            ? 'Hoy competís, pero todavía no tenés un equipo armado. Consultá con el organizador.'
            : 'Hoy competís. Los tiempos de las pruebas individuales se publican cuando termina cada serie.'}
        </p>
      </Card>
    );
  }

  const remaining = running ? (heat!.startedAt as number) + live.postaDurationMs - now : null;
  const liveUrl = `${window.location.origin}/en-vivo/${live.competitionId}${team ? `?equipo=${team.id}` : ''}`;
  const shareUrl = `https://wa.me/?text=${encodeURIComponent(
    `Seguí en vivo ${team ? `a ${team.name} en ` : ''}${live.name}: ${liveUrl}`,
  )}`;
  const heatName = heat ? heat.name || (heat.startTime ? `Serie ${heat.startTime}` : `Serie ${heat.order}`) : null;
  // La serie puede seguir pendiente aunque los tiempos ya se hayan cargado y la posta esté cerrada.
  const heatLabel =
    heat?.status === 'RUNNING'
      ? 'Corriendo'
      : heat?.status === 'FINISHED' || board?.closed
        ? 'Finalizada'
        : (board?.legsCount ?? 0) > 0
          ? 'Corriendo'
          : 'Esperando la largada';
  const heatTone = heatLabel === 'Corriendo' ? 'green' : heatLabel === 'Finalizada' ? 'slate' : 'amber';

  return (
    <Card className="ring-2 ring-brand-300">
      {header}
      <div className="mt-3 space-y-4">
        <p className="text-sm text-slate-600">
          Tu equipo: <strong>{team?.name}</strong>
          {team && team.members.length > 0 && <span className="text-slate-500"> · {team.members.join(', ')}</span>}
        </p>

        <a
          href={shareUrl}
          target="_blank"
          rel="noreferrer"
          className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-3 py-2 text-sm font-semibold text-white hover:bg-emerald-700"
        >
          Compartir el seguimiento por WhatsApp
        </a>

        {!heat && (
          <p className="rounded-xl bg-slate-100 p-4 text-sm text-slate-600">
            Todavía no te asignaron una serie. Cuando el organizador la arme, la vas a ver acá.
          </p>
        )}

        {heat && (
          <div className="flex flex-wrap items-center gap-3">
            <Badge tone={heatTone}>{heatLabel}</Badge>
            <span className="font-semibold text-slate-900">{heatName}</span>
            <span className="rounded-lg bg-brand-50 px-3 py-1 text-lg font-extrabold text-navy">
              {heat.lane ? `Carril ${heat.lane}` : 'Carril a sortear'}
            </span>
          </div>
        )}

        {running && remaining !== null && (
          <div className="rounded-2xl bg-slate-900 p-4 text-center text-white">
            <p className="text-xs uppercase tracking-wide text-slate-300">
              {remaining > 0 ? 'Tiempo restante' : 'Tiempo cumplido'}
            </p>
            <p className="font-mono text-5xl font-extrabold tabular-nums">{countdown(remaining)}</p>
          </div>
        )}

        {board && heat && (heat.status !== 'PENDING' || board.closed || board.legsCount > 0) && (
          <>
            <div className="grid grid-cols-3 gap-3 text-center">
              <div className="rounded-xl bg-slate-50 p-3">
                <p className="text-xs text-slate-500">Metros</p>
                <p className="text-xl font-bold text-slate-900">{formatMeters(board.distanceMeters)}</p>
              </div>
              <div className="rounded-xl bg-slate-50 p-3">
                <p className="text-xs text-slate-500">Pasadas</p>
                <p className="text-xl font-bold text-slate-900">{board.legsCount}</p>
              </div>
              <div className="rounded-xl bg-slate-50 p-3">
                <p className="text-xs text-slate-500">{board.officialPosition ? 'Puesto oficial' : `Puesto${board.partial ? ' parcial' : ''}`}</p>
                <p className="text-xl font-bold text-slate-900">{board.position ? `${board.position}°` : '—'}</p>
              </div>
            </div>

            <p className="text-sm text-slate-600">
              {board.closed
                ? 'Tu equipo terminó.'
                : board.currentSwimmer
                  ? `Está nadando: ${board.currentSwimmer}`
                  : 'Esperando la próxima pasada.'}
              {board.lastLeg && (
                <span className="text-slate-500">
                  {' '}
                  · Última pasada: {board.lastLeg.swimmerName} ({formatSwimTime(board.lastLeg.timeMs)})
                </span>
              )}
            </p>
            <LiveLegList legs={board.legs} />

            {board.ranking.length > 1 && (
              <div>
                <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-slate-500">
                  {board.categoryLabel ?? 'Tu categoría'}
                </p>
                <ol className="divide-y divide-slate-100 rounded-xl ring-1 ring-slate-200">
                  {board.ranking.map((row) => (
                    <li
                      key={row.teamId}
                      className={`flex items-center justify-between gap-3 px-3 py-2 text-sm ${row.mine ? 'bg-brand-50 font-semibold' : ''}`}
                    >
                      <span>
                        {row.position}° · {row.name}
                        {row.mine ? ' (vos)' : ''}
                      </span>
                      <span className="tabular-nums text-slate-700">{formatMeters(row.distanceMeters)}</span>
                    </li>
                  ))}
                </ol>
              </div>
            )}
          </>
        )}
      </div>
    </Card>
  );
}
