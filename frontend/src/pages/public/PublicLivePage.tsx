import { useCallback, useEffect, useState } from 'react';
import { useParams, useSearchParams } from 'react-router-dom';
import { sortByLane, type PublicLiveBoard } from '@competencias/shared';
import { api, errorMessage } from '../../api';
import { Alert, Badge, Card, Spinner } from '../../components/ui';
import { formatDate, formatMeters, heatTitle } from '../../format';
import { LiveLegList } from '../../components/LiveLegList';
import { usePolling, useThrottledCallback } from '../../hooks';
import { POLL_CONNECTED_MS, POLL_DISCONNECTED_MS, useRealtime } from '../../realtime';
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

/**
 * Seguimiento en vivo para el público (amigos y familiares): sin login, pensado para el celular.
 * Muestra la serie en marcha con su cuenta regresiva, los carriles con los metros nadados y el ranking parcial.
 * `?equipo=ID` resalta un equipo.
 */
export function PublicLivePage() {
  const { id = '' } = useParams();
  const [search] = useSearchParams();
  const highlighted = search.get('equipo');
  const [board, setBoard] = useState<PublicLiveBoard | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(() => serverClock.now());

  const load = useCallback(async () => {
    try {
      setBoard(await api.get<PublicLiveBoard>(`/api/public/competitions/${id}/live-board`));
      setError(null);
    } catch (err) {
      setError(errorMessage(err));
    }
  }, [id]);

  const refresh = useThrottledCallback(load, 1000);
  const { connected } = useRealtime({
    competitionId: id,
    role: 'viewer',
    // Antes y después del día de la competencia no hay nada en vivo: alcanza con la consulta periódica.
    enabled: board?.phase === 'live',
    onMessage: () => refresh(),
    onConnected: refresh,
  });
  const pollMs = board && board.phase !== 'live' ? 60_000 : connected ? POLL_CONNECTED_MS : POLL_DISCONNECTED_MS * 2;
  usePolling(refresh, pollMs);

  useEffect(() => {
    const timer = setInterval(() => setNow(serverClock.now()), 500);
    return () => clearInterval(timer);
  }, []);

  if (!board) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50 px-4">
        {error ? <Alert>{error}</Alert> : <Spinner />}
      </div>
    );
  }

  const { heats, competition } = board;
  const teamById = new Map(board.teams.map((t) => [t.teamId, t]));
  const running = heats.find((h) => h.status === 'RUNNING') ?? null;
  const durationMs = competition.postaDurationMinutes * 60_000;
  const remaining = running?.startedAt ? running.startedAt + durationMs - now : null;
  const allFinished = heats.length > 0 && heats.every((h) => h.status === 'FINISHED');
  const heatsWithTeams = heats.filter((h) => h.lanes.length > 0);

  return (
    <div className="min-h-screen bg-slate-50 pb-10">
      <header className="bg-gradient-to-b from-navy to-slate-900 px-4 pb-6 pt-5 text-white">
        <div className="mx-auto max-w-xl">
          <p className="text-xs uppercase tracking-wide text-slate-300">Piletas Pacífico · en vivo</p>
          <h1 className="text-2xl font-extrabold">{competition.name}</h1>
          <p className="text-sm text-slate-300">
            {formatDate(competition.date)} · {competition.location}
          </p>
          <p className={`mt-1 text-xs font-medium ${connected ? 'text-emerald-300' : 'text-amber-300'}`}>
            {board.phase === 'live' ? (connected ? '● Actualizándose en vivo' : '● Actualizando cada unos segundos…') : ''}
          </p>

          {running && remaining !== null && (
            <div className="mt-4 rounded-2xl bg-white/10 p-4 text-center">
              <p className="text-xs uppercase tracking-wide text-slate-300">
                {heatTitle(running, heats.findIndex((h) => h.id === running.id))} ·{' '}
                {remaining > 0 ? 'tiempo restante' : 'tiempo cumplido'}
              </p>
              <p className={`font-mono text-6xl font-extrabold tabular-nums ${remaining <= 0 ? 'text-rose-400' : ''}`}>
                {countdown(remaining)}
              </p>
            </div>
          )}
        </div>
      </header>

      <main className="mx-auto mt-4 max-w-xl space-y-4 px-4">
        {error && <Alert tone="amber">No se pudo actualizar: {error}</Alert>}
        {board.phase === 'before' && (
          <Alert tone="sky">La competencia es el {formatDate(competition.date)}. Volvé ese día para seguirla en vivo.</Alert>
        )}
        {board.phase === 'after' && <Alert tone="sky">La competencia ya terminó. Estos son los resultados finales.</Alert>}
        {board.phase === 'live' && heatsWithTeams.length === 0 && (
          <Alert tone="sky">Todavía no hay series armadas. Cuando el organizador las arme, las vas a ver acá.</Alert>
        )}
        {allFinished && board.phase !== 'after' && <Alert tone="green">Todas las series terminaron. ¡Gracias por acompañar!</Alert>}

        {heatsWithTeams.map((heat) => {
          const index = heats.findIndex((h) => h.id === heat.id);
          const heatTeams = heat.lanes.map((entry) => teamById.get(entry.teamId)).filter((team) => team !== undefined);
          // La serie puede seguir pendiente aunque ya haya pasadas o todas las postas estén cerradas.
          const heatLabel =
            heat.status === 'RUNNING'
              ? 'Corriendo'
              : heat.status === 'FINISHED' || (heatTeams.length > 0 && heatTeams.every((team) => team.closed))
                ? 'Finalizada'
                : heatTeams.some((team) => team.legsCount > 0)
                  ? 'Corriendo'
                  : 'Próxima';
          const heatTone = heatLabel === 'Corriendo' ? 'green' : heatLabel === 'Finalizada' ? 'slate' : 'amber';
          return (
            <Card key={heat.id} className={heatLabel === 'Corriendo' ? 'ring-2 ring-emerald-400' : ''}>
              <div className="mb-3 flex items-center justify-between gap-2">
                <h2 className="font-semibold text-slate-900">{heatTitle(heat, index)}</h2>
                <Badge tone={heatTone}>{heatLabel}</Badge>
              </div>
              <ul className="space-y-2">
                {sortByLane(heat.lanes).map((entry) => {
                  const team = teamById.get(entry.teamId);
                  if (!team) return null;
                  const mine = highlighted === team.teamId;
                  const started = heat.status !== 'PENDING' || Boolean(team.closed) || team.legsCount > 0;
                  return (
                    <li
                      key={entry.teamId}
                      className={`rounded-xl p-3 ring-1 ${mine ? 'bg-brand-50 ring-brand-400' : 'bg-slate-50 ring-slate-200'}`}
                    >
                      <div className="flex items-center gap-3">
                        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-brand-600 text-xl font-extrabold text-white">
                          {entry.lane ?? '?'}
                        </span>
                        <div className="min-w-0 flex-1">
                          <p className="truncate font-semibold text-slate-900">{team.name}</p>
                          <p className="truncate text-xs text-slate-500">
                            {team.ageCategoryName ?? ''}
                            {started && team.currentSwimmer && !team.closed ? ` · Nada: ${team.currentSwimmer}` : ''}
                            {team.closed ? ' · Terminó' : ''}
                          </p>
                        </div>
                        {started && (
                          <div className="text-right">
                            <p className="font-mono text-xl font-extrabold tabular-nums text-emerald-600">
                              {formatMeters(team.distanceMeters)}
                            </p>
                            {team.position && (
                              <p className="text-xs text-slate-500">
                                {team.position}° {team.officialPosition ? 'oficial' : board.partial ? 'parcial' : ''}
                              </p>
                            )}
                          </div>
                        )}
                      </div>
                      {started && <LiveLegList legs={team.legs} />}
                    </li>
                  );
                })}
              </ul>
            </Card>
          );
        })}

        {board.ranking.length > 0 && (
          <Card title={board.partial ? 'Posiciones parciales' : 'Posiciones finales'}>
            <div className="space-y-4">
              {board.ranking.map((group) => (
                <div key={group.key}>
                  <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-slate-500">{group.label}</p>
                  <ol className="divide-y divide-slate-100 rounded-xl ring-1 ring-slate-200">
                    {group.teams.map((row) => (
                      <li
                        key={row.teamId}
                        className={`flex items-center justify-between gap-3 px-3 py-2 text-sm ${
                          highlighted === row.teamId ? 'bg-brand-50 font-semibold' : ''
                        }`}
                      >
                        <span className="min-w-0 truncate">
                          {row.position}° · {row.name}
                        </span>
                        <span className="shrink-0 tabular-nums text-slate-700">{formatMeters(row.distanceMeters)}</span>
                      </li>
                    ))}
                  </ol>
                </div>
              ))}
            </div>
          </Card>
        )}
      </main>
    </div>
  );
}
