import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  formatStopwatch,
  formatSwimTime,
  sortByLane,
  teamGenderLabel,
  type Competition,
  type Heat,
  type HeatLane,
  type LiveBoard,
  type LiveBoardTeam,
} from '@competencias/shared';
import { api, errorMessage } from '../../../api';
import { Alert, Badge, Button, Card, Spinner } from '../../../components/ui';
import { formatMeters, heatTitle } from '../../../format';
import { usePolling, useThrottledCallback, useWakeLock } from '../../../hooks';
import { POLL_CONNECTED_MS, POLL_DISCONNECTED_MS, useRealtime } from '../../../realtime';
import { serverClock } from '../../../serverClock';
import { LaneBoard, type LaneTeamInfo } from '../components/LaneBoard';
import { LiveShareCard } from '../components/LiveShareCard';
import { LiveLegList } from '../../../components/LiveLegList';
import { useLaneSaver } from '../components/useLaneSaver';

/** Si el celular no avisó en este tiempo, se marca como "sin señal". */
const STALE_BEAT_MS = 30_000;

/**
 * Gestión del día de la carrera (solo posta americana): iniciar el cronómetro de la serie,
 * ver qué hace cada equipo en tiempo real, la próxima serie (con sorteo de carriles) y el ranking parcial.
 */
export function LiveTab({ competition }: { competition: Competition }) {
  const [board, setBoard] = useState<LiveBoard | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(() => serverClock.now());
  const wake = useWakeLock(true);

  const base = `/api/competitions/${competition.id}`;
  const durationMs = competition.postaDurationMinutes * 60_000;

  const load = useCallback(async () => {
    try {
      const data = await api.get<LiveBoard>(`${base}/live-board`);
      setBoard(data);
      setError(null);
    } catch (err) {
      setError(errorMessage(err));
    }
  }, [base]);

  const resync = useCallback(() => void load(), [load]);
  const laneSaver = useLaneSaver(competition.id, setError, resync);

  const refresh = useThrottledCallback(() => {
    if (laneSaver.isBusy()) return;
    void load();
  }, 1000);
  const { connected } = useRealtime({
    competitionId: competition.id,
    role: 'organizer',
    onMessage: () => refresh(),
    onConnected: refresh,
  });
  usePolling(refresh, connected ? POLL_CONNECTED_MS : POLL_DISCONNECTED_MS);

  useEffect(() => {
    const timer = setInterval(() => setNow(serverClock.now()), 100);
    return () => clearInterval(timer);
  }, []);

  const teamInfo = useMemo(() => {
    const map = new Map<string, LaneTeamInfo>();
    for (const team of board?.teams ?? []) {
      const gender = team.genderCategory === 'UNICA' ? '' : teamGenderLabel(team.genderCategory);
      map.set(team.teamId, { name: team.name, detail: [team.ageCategoryName, gender].filter(Boolean).join(' · ') });
    }
    return map;
  }, [board?.teams]);

  if (error && !board) return <Alert>{error}</Alert>;
  if (!board) return <Spinner />;

  const heats = board.heats;
  const teamById = new Map(board.teams.map((t) => [t.teamId, t]));
  const running = heats.find((h) => h.status === 'RUNNING') ?? null;
  const pending = heats.filter((h) => h.status === 'PENDING');
  const finished = heats.filter((h) => h.status === 'FINISHED');
  const nextHeat = pending.find((h) => h.lanes.length > 0) ?? null;
  const indexOf = (heat: Heat) => heats.findIndex((h) => h.id === heat.id);

  function changeLanes(heat: Heat, lanes: HeatLane[]) {
    setBoard((current) =>
      current ? { ...current, heats: current.heats.map((h) => (h.id === heat.id ? { ...h, lanes } : h)) } : current,
    );
    laneSaver.save(heat.id, lanes);
  }

  async function start(heat: Heat) {
    if (!board) return;
    const names = (ids: string[]) => ids.map((id) => teamById.get(id)?.name ?? 'Equipo').join(', ');
    const withoutLane = heat.lanes.filter((l) => l.lane === null);
    const withLegs = heat.lanes.filter((l) => (teamById.get(l.teamId)?.legsCount ?? 0) > 0);
    const otherRunning = heats.find((h) => h.status === 'RUNNING' && h.id !== heat.id) ?? null;

    let message = `¿Iniciar el cronómetro de "${heatTitle(heat, indexOf(heat))}"? Largan ${heat.lanes.length} equipos.`;
    if (withoutLane.length > 0) {
      message += `\n\nHay equipos sin carril (${names(withoutLane.map((l) => l.teamId))}). ¿Iniciar igual?`;
    }
    if (otherRunning) {
      message += `\n\nYa hay otra serie corriendo ("${heatTitle(otherRunning, indexOf(otherRunning))}"). Si largás esta, las dos corren a la vez.`;
    }
    if (withLegs.length > 0) {
      message += `\n\nSe borran las pasadas ya cargadas de: ${names(withLegs.map((l) => l.teamId))}.`;
    }
    if (!window.confirm(message)) return;

    setBusy(true);
    try {
      await api.post(`${base}/heats/${heat.id}/start`, {
        force: otherRunning ? true : undefined,
        clearResults: withLegs.length > 0 ? true : undefined,
      });
      await load();
    } catch (err) {
      setError(errorMessage(err));
      void load();
    } finally {
      setBusy(false);
    }
  }

  async function end(heat: Heat) {
    const open = heat.lanes.filter((l) => teamById.get(l.teamId) && !teamById.get(l.teamId)!.closed);
    const message =
      open.length > 0
        ? `Hay equipos que todavía no cerraron la posta (${open.length}). ¿Finalizar la serie igual?`
        : '¿Finalizar la serie?';
    if (!window.confirm(message)) return;
    await runAction(`${base}/heats/${heat.id}/end`);
  }

  async function reset(heat: Heat) {
    if (
      !window.confirm(
        `¿Volver "${heatTitle(heat, indexOf(heat))}" a pendiente? Se borran las pasadas cargadas de sus equipos. Usalo solo si largó por error.`,
      )
    ) {
      return;
    }
    await runAction(`${base}/heats/${heat.id}/reset`);
  }

  async function runAction(path: string) {
    setBusy(true);
    try {
      await api.post(path, {});
      await load();
    } catch (err) {
      setError(errorMessage(err));
      void load();
    } finally {
      setBusy(false);
    }
  }

  function openScreen() {
    window.open(
      `/admin/competencias/${competition.id}/pantalla`,
      'pantalla-publico',
      'popup=yes,width=1280,height=720',
    );
  }

  const runningElapsed = running?.startedAt ? Math.max(0, now - running.startedAt) : 0;
  const runningRemaining = Math.max(0, durationMs - runningElapsed);

  function laneBoardFor(heat: Heat) {
    return (
      <LaneBoard
        lanes={heat.lanes}
        laneCount={board!.laneCount}
        teams={teamInfo}
        resetKey={heat.id}
        status={laneSaver.status[heat.id] ?? null}
        onChange={(lanes) => changeLanes(heat, lanes)}
      />
    );
  }

  return (
    <div className="space-y-4">
      {error && <Alert>{error}</Alert>}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <Badge tone={connected ? 'green' : 'amber'}>{connected ? 'En vivo' : 'Actualizando cada pocos segundos'}</Badge>
          {!wake.supported && <span className="text-amber-700">Este navegador no puede mantener la pantalla encendida.</span>}
        </div>
        <Button variant="secondary" onClick={openScreen}>
          Abrir pantalla del público
        </Button>
      </div>

      <LiveShareCard competitionId={competition.id} competitionName={competition.name} />

      {heats.length === 0 && (
        <Alert tone="amber">
          Todavía no hay series programadas. Armalas en la pestaña <strong>Programación</strong>. Los equipos sin serie se
          cronometran con inicio manual.
        </Alert>
      )}

      {/* Serie en curso */}
      {running && (
        <Card
          title={
            <span className="flex flex-wrap items-center gap-2">
              {heatTitle(running, indexOf(running))}
              <Badge tone="green">Corriendo</Badge>
            </span>
          }
          actions={
            <div className="flex gap-2">
              <Button size="sm" variant="ghost" className="text-rose-700" onClick={() => reset(running)} disabled={busy}>
                Largó por error
              </Button>
              <Button variant="danger" onClick={() => end(running)} disabled={busy}>
                Finalizar serie
              </Button>
            </div>
          }
        >
          <div className="mb-4 flex flex-wrap items-end justify-between gap-4 rounded-xl bg-slate-900 px-5 py-4 text-white">
            <div>
              <p className="text-xs uppercase tracking-wide text-slate-400">Tiempo restante</p>
              <p className="font-mono text-6xl font-bold tabular-nums">{formatStopwatch(runningRemaining)}</p>
            </div>
            <div className="text-right">
              <p className="text-xs uppercase tracking-wide text-slate-400">Transcurrido</p>
              <p className="font-mono text-2xl tabular-nums text-slate-200">
                {formatStopwatch(Math.min(runningElapsed, durationMs))}
              </p>
            </div>
          </div>

          {running.lanes.some((l) => !teamById.get(l.teamId)?.timekeeper) && (
            <div className="mb-3">
              <Alert tone="amber">
                Hay equipos sin cronometrista:{' '}
                <strong>
                  {running.lanes
                    .filter((l) => !teamById.get(l.teamId)?.timekeeper)
                    .map((l) => teamById.get(l.teamId)?.name ?? 'Equipo')
                    .join(', ')}
                </strong>
                . Sus tiempos no se están cargando.
              </Alert>
            </div>
          )}

          <ul className="divide-y divide-slate-100 rounded-lg ring-1 ring-slate-200">
            {sortByLane(running.lanes).map((entry) => {
              const team = teamById.get(entry.teamId);
              return team ? (
                <RunningRow key={entry.teamId} team={team} lane={entry.lane} competitionId={competition.id} />
              ) : null;
            })}
          </ul>
        </Card>
      )}

      {/* Próxima serie */}
      {nextHeat && (
        <Card
          title={
            <span className="flex flex-wrap items-center gap-2">
              Próxima serie · {heatTitle(nextHeat, indexOf(nextHeat))}
              <Badge tone="sky">{nextHeat.lanes.length} equipos</Badge>
            </span>
          }
        >
          <div className="space-y-4">
            {laneBoardFor(nextHeat)}
            <HeatLegDetails heat={nextHeat} teamById={teamById} />
            <Button size="lg" className="w-full" onClick={() => start(nextHeat)} disabled={busy}>
              ▶ Iniciar cronómetro
            </Button>
          </div>
        </Card>
      )}

      {/* Resto de las series pendientes */}
      {pending
        .filter((h) => h.id !== nextHeat?.id)
        .map((heat) => (
          <details key={heat.id} className="rounded-xl bg-white p-4 shadow-sm ring-1 ring-slate-200">
            <summary className="cursor-pointer text-sm font-semibold text-slate-800">
              {heatTitle(heat, indexOf(heat))} · {heat.lanes.length} equipos · pendiente
            </summary>
            <div className="mt-3 space-y-3">
              {laneBoardFor(heat)}
              {heat.lanes.length > 0 && (
                <Button className="w-full" variant="secondary" onClick={() => start(heat)} disabled={busy}>
                  ▶ Iniciar esta serie
                </Button>
              )}
            </div>
          </details>
        ))}

      {/* Ranking parcial */}
      <Card
        title={
          <span className="flex flex-wrap items-center gap-2">
            Ranking por categoría
            {board.partial && <Badge tone="amber">Parcial</Badge>}
          </span>
        }
      >
        {board.ranking.length === 0 ? (
          <p className="text-sm text-slate-500">Todavía no hay equipos con metros nadados.</p>
        ) : (
          <div className="grid gap-4 md:grid-cols-2">
            {board.ranking.map((group) => (
              <div key={group.key}>
                <h3 className="mb-1 text-sm font-semibold text-slate-800">{group.label}</h3>
                <ol className="divide-y divide-slate-100 rounded-lg ring-1 ring-slate-200">
                  {group.teams.map((team) => (
                    <li key={team.teamId} className="flex items-center gap-3 px-3 py-2 text-sm">
                      <span className="w-6 font-bold text-brand-700">{team.position}°</span>
                      <span className="min-w-0 flex-1 truncate font-medium">{team.name}</span>
                      <span className="font-mono font-semibold">{formatMeters(team.distanceMeters)}</span>
                      {team.closed && <Badge>Cerrada</Badge>}
                    </li>
                  ))}
                </ol>
              </div>
            ))}
          </div>
        )}
      </Card>

      {/* Series finalizadas */}
      {finished.length > 0 && (
        <details className="rounded-xl bg-white p-4 shadow-sm ring-1 ring-slate-200">
          <summary className="cursor-pointer text-sm font-semibold text-slate-800">
            Series finalizadas ({finished.length})
          </summary>
          <ul className="mt-3 space-y-3">
            {finished.map((heat) => (
              <li key={heat.id}>
                <div className="flex items-center justify-between gap-2">
                  <p className="text-sm font-semibold">{heatTitle(heat, indexOf(heat))}</p>
                  <Button size="sm" variant="ghost" className="text-rose-700" onClick={() => reset(heat)} disabled={busy}>
                    Volver a pendiente
                  </Button>
                </div>
                <ul className="mt-1 divide-y divide-slate-100 rounded-lg ring-1 ring-slate-200">
                  {sortByLane(heat.lanes).map((entry) => {
                    const team = teamById.get(entry.teamId);
                    return team ? (
                      <li key={entry.teamId} className="px-3 py-2 text-sm">
                        <div className="flex items-center gap-3">
                          <span className="w-14 text-slate-500">{entry.lane ? `Carril ${entry.lane}` : '—'}</span>
                          <span className="min-w-0 flex-1 truncate font-medium">{team.name}</span>
                          <span className="font-mono font-semibold">{formatMeters(team.distanceMeters)}</span>
                        </div>
                        <LiveLegList legs={team.legs} />
                      </li>
                    ) : null;
                  })}
                </ul>
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

function HeatLegDetails({ heat, teamById }: { heat: Heat; teamById: Map<string, LiveBoardTeam> }) {
  const rows = sortByLane(heat.lanes)
    .map((entry) => ({ entry, team: teamById.get(entry.teamId) }))
    .filter((row): row is { entry: HeatLane; team: LiveBoardTeam } => Boolean(row.team && (row.team.legs?.length ?? 0) > 0));
  if (rows.length === 0) return null;
  return (
    <ul className="divide-y divide-slate-100 rounded-lg ring-1 ring-slate-200">
      {rows.map(({ entry, team }) => (
        <li key={team.teamId} className="px-3 py-2">
          <p className="text-sm font-medium text-slate-900">
            {entry.lane ? `Carril ${entry.lane} · ` : ''}
            {team.name}
          </p>
          <LiveLegList legs={team.legs} />
        </li>
      ))}
    </ul>
  );
}

function RunningRow({ team, lane, competitionId }: { team: LiveBoardTeam; lane: number | null; competitionId: string }) {
  const stale = team.timekeeper && team.timekeeper.lastBeatAgeMs > STALE_BEAT_MS;
  return (
    <li className="grid gap-2 px-3 py-3 sm:grid-cols-[3.5rem_1fr_9rem_1fr_auto] sm:items-start">
      <span className="flex h-10 w-10 items-center justify-center rounded-lg bg-slate-800 text-lg font-bold text-white">
        {lane ?? '—'}
      </span>
      <div className="min-w-0">
        <p className="truncate font-semibold text-slate-900">{team.name}</p>
        <p className="truncate text-xs text-slate-500">
          {[team.ageCategoryName, team.genderCategory === 'UNICA' ? '' : teamGenderLabel(team.genderCategory)]
            .filter(Boolean)
            .join(' · ')}
        </p>
      </div>
      <div>
        <p className="font-mono text-xl font-bold text-brand-700">{formatMeters(team.distanceMeters)}</p>
        <p className="text-xs text-slate-500">
          {team.legsCount} pasadas{team.position ? ` · ${team.position}° ${team.officialPosition ? 'oficial' : 'en su categoría'}` : ''}
        </p>
      </div>
      <div className="min-w-0 text-xs text-slate-600">
        {team.closed ? (
          <Badge tone="green">Posta cerrada</Badge>
        ) : (
          <>
            <p className="truncate">
              Nada: <strong>{team.currentSwimmer ?? '—'}</strong>
            </p>
            <p className="truncate">
              Última: {team.lastLeg ? `${team.lastLeg.swimmerName} · ${formatSwimTime(team.lastLeg.timeMs)}` : '—'}
            </p>
            <LiveLegList legs={team.legs} />
          </>
        )}
        {team.closed && <LiveLegList legs={team.legs} />}
        <p className="truncate">
          {team.timekeeper ? (
            <span className={stale ? 'text-amber-700' : ''}>
              Cronometra {team.timekeeper.firstName} {team.timekeeper.lastName}
              {stale ? ` · sin señal hace ${Math.round(team.timekeeper.lastBeatAgeMs / 1000)} s` : ''}
            </span>
          ) : (
            <span className="font-semibold text-rose-700">Sin cronometrista</span>
          )}
        </p>
      </div>
      <Link to={`/admin/competencias/${competitionId}/cronometro?team=${team.teamId}`}>
        <Button size="sm" variant="secondary">
          Abrir cronómetro
        </Button>
      </Link>
    </li>
  );
}
