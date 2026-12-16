import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  DEFAULT_LANE_COUNT,
  MAX_LANES,
  buildAutoSchedule,
  drawLanes,
  firstFreeLane,
  teamGenderLabel,
  type Competition,
  type Heat,
  type HeatLane,
  type Team,
} from '@competencias/shared';
import { api, errorMessage } from '../../../api';
import { Alert, Badge, Button, Card, Field, Input, Select, Spinner } from '../../../components/ui';
import { usePolling, useThrottledCallback } from '../../../hooks';
import { POLL_CONNECTED_MS, POLL_DISCONNECTED_MS, useRealtime } from '../../../realtime';
import { LaneBoard, type LaneTeamInfo } from '../components/LaneBoard';
import { useLaneSaver } from '../components/useLaneSaver';

interface SchedulePayload {
  laneCount: number;
  heats: Heat[];
}

const TMP_PREFIX = 'tmp-';

function heatTitle(heat: Heat, index: number): string {
  return heat.name || (heat.startTime ? `Serie ${index + 1} · ${heat.startTime}` : `Serie ${index + 1}`);
}

/**
 * Programación de la competencia (solo posta americana): series con horario y un equipo por carril.
 * Cada cambio se guarda enseguida; el sorteo de carriles se puede rehacer hasta último momento.
 */
export function ScheduleTab({ competition }: { competition: Competition }) {
  const [teams, setTeams] = useState<Team[] | null>(null);
  const [heats, setHeats] = useState<Heat[] | null>(null);
  const [laneCount, setLaneCount] = useState(competition.laneCount ?? DEFAULT_LANE_COUNT);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [autoOpen, setAutoOpen] = useState(false);
  const [autoStart, setAutoStart] = useState('10:00');
  const [autoGap, setAutoGap] = useState(String(competition.postaDurationMinutes + 5));
  const [autoKeepLanes, setAutoKeepLanes] = useState(true);

  const base = `/api/competitions/${competition.id}`;
  const queue = useRef<Promise<void>>(Promise.resolve());
  const structuralBusy = useRef(0);

  const load = useCallback(async () => {
    try {
      const [teamData, schedule] = await Promise.all([
        api.get<{ teams: Team[] }>(`${base}/teams`),
        api.get<SchedulePayload>(`${base}/schedule`),
      ]);
      setTeams(teamData.teams);
      setHeats(schedule.heats);
      setLaneCount(schedule.laneCount);
    } catch (err) {
      setError(errorMessage(err));
    }
  }, [base]);

  const resync = useCallback(() => void load(), [load]);
  const laneSaver = useLaneSaver(competition.id, setError, resync);

  // Recargas por avisos o por respaldo: se saltean mientras se está guardando algo.
  const refresh = useThrottledCallback(() => {
    if (laneSaver.isBusy() || structuralBusy.current > 0) return;
    void load();
  }, 1000);
  const { connected } = useRealtime({
    competitionId: competition.id,
    role: 'organizer',
    onMessage: (message) => {
      if (message.type === 'heat') refresh();
    },
    onConnected: refresh,
  });
  usePolling(refresh, connected ? POLL_CONNECTED_MS : POLL_DISCONNECTED_MS * 3);

  useEffect(() => {
    void load();
  }, [load]);

  const teamInfo = useMemo(() => {
    const map = new Map<string, LaneTeamInfo>();
    for (const team of teams ?? []) {
      const detail = [team.ageCategoryName, team.genderCategory === 'UNICA' ? '' : teamGenderLabel(team.genderCategory)]
        .filter(Boolean)
        .join(' · ');
      map.set(team.id, { name: team.name, detail });
    }
    return map;
  }, [teams]);

  const assignedIds = useMemo(
    () => new Set((heats ?? []).flatMap((h) => h.lanes.map((l) => l.teamId))),
    [heats],
  );
  const unassignedTeams = (teams ?? []).filter((t) => !assignedIds.has(t.id));
  const lockedHeats = (heats ?? []).filter((h) => h.status !== 'PENDING');

  /** Guarda el cronograma completo (series pendientes) en orden, y toma como verdad lo que responde el servidor. */
  function persist(nextHeats: Heat[], nextLaneCount: number) {
    setHeats(nextHeats);
    setLaneCount(nextLaneCount);
    setSaving(true);
    structuralBusy.current += 1;
    queue.current = queue.current
      .then(async () => {
        const pending = nextHeats.filter((h) => h.status === 'PENDING');
        const data = await api.put<SchedulePayload>(`${base}/schedule`, {
          laneCount: nextLaneCount,
          heats: pending.map((h) => ({
            id: h.id.startsWith(TMP_PREFIX) ? undefined : h.id,
            name: h.name ?? undefined,
            startTime: h.startTime,
            lanes: h.lanes,
          })),
        });
        setError(null);
        // Si hay más cambios en cola, el último guardado es el que manda.
        if (structuralBusy.current === 1) {
          setHeats(data.heats);
          setLaneCount(data.laneCount);
        }
      })
      .catch((err) => {
        setError(errorMessage(err));
        void load();
      })
      .finally(() => {
        structuralBusy.current -= 1;
        if (structuralBusy.current === 0) setSaving(false);
      });
  }

  function updateHeat(heatId: string, patch: Partial<Heat>, save: boolean) {
    const next = (heats ?? []).map((h) => (h.id === heatId ? { ...h, ...patch } : h));
    if (save) persist(next, laneCount);
    else setHeats(next);
  }

  function addHeat() {
    const next: Heat = {
      id: `${TMP_PREFIX}${Date.now()}`,
      order: (heats ?? []).length + 1,
      startTime: null,
      lanes: [],
      status: 'PENDING',
      startedAt: null,
      endedAt: null,
    };
    persist([...(heats ?? []), next], laneCount);
  }

  function removeHeat(heat: Heat) {
    if (heat.lanes.length > 0 && !window.confirm('La serie tiene equipos. ¿Quitarla? Los equipos quedan sin programar.')) return;
    persist((heats ?? []).filter((h) => h.id !== heat.id), laneCount);
  }

  function moveHeat(heatId: string, direction: -1 | 1) {
    const list = [...(heats ?? [])];
    const index = list.findIndex((h) => h.id === heatId);
    const target = index + direction;
    if (index < 0 || target < 0 || target >= list.length) return;
    if (list[target].status !== 'PENDING') return;
    [list[index], list[target]] = [list[target], list[index]];
    persist(list, laneCount);
  }

  function addTeamToHeat(heat: Heat, teamId: string) {
    if (!teamId) return;
    const lane = firstFreeLane(heat.lanes, laneCount);
    const lanes: HeatLane[] = [...heat.lanes, { teamId, lane }];
    updateHeat(heat.id, { lanes }, true);
  }

  function removeTeamFromHeat(heat: Heat, teamId: string) {
    updateHeat(heat.id, { lanes: heat.lanes.filter((l) => l.teamId !== teamId) }, true);
  }

  function moveTeamToHeat(heat: Heat, teamId: string, targetId: string) {
    if (!targetId) return;
    const next = (heats ?? []).map((h) => {
      if (h.id === heat.id) return { ...h, lanes: h.lanes.filter((l) => l.teamId !== teamId) };
      if (h.id === targetId) return { ...h, lanes: [...h.lanes, { teamId, lane: firstFreeLane(h.lanes, laneCount) }] };
      return h;
    });
    persist(next, laneCount);
  }

  function changeLanes(heat: Heat, lanes: HeatLane[]) {
    setHeats((current) => (current ?? []).map((h) => (h.id === heat.id ? { ...h, lanes } : h)));
    if (heat.id.startsWith(TMP_PREFIX)) return;
    laneSaver.save(heat.id, lanes);
  }

  function changeLaneCount(value: string) {
    const parsed = Math.round(Number(value));
    if (!Number.isFinite(parsed) || parsed < 1 || parsed > MAX_LANES || parsed === laneCount) return;
    persist(heats ?? [], parsed);
  }

  function drawAll() {
    const next = (heats ?? []).map((h) =>
      h.status === 'PENDING' && h.lanes.length > 0 ? { ...h, lanes: drawLanes(h.lanes, laneCount) } : h,
    );
    persist(next, laneCount);
  }

  function autoArrange() {
    const hasPending = (heats ?? []).some((h) => h.status === 'PENDING' && h.lanes.length > 0);
    if (hasPending && !window.confirm('Se reemplazan las series pendientes por un armado nuevo. ¿Continuar?')) return;
    const lockedTeamIds = new Set(lockedHeats.flatMap((h) => h.lanes.map((l) => l.teamId)));
    const teamIds = (teams ?? [])
      .filter((t) => !lockedTeamIds.has(t.id))
      .sort((a, b) => a.name.localeCompare(b.name, 'es', { numeric: true }))
      .map((t) => t.id);
    const built = buildAutoSchedule({
      teamIds,
      laneCount,
      firstStartTime: autoStart || null,
      gapMinutes: Math.max(1, Math.round(Number(autoGap) || 1)),
      assignLanes: !autoKeepLanes,
    });
    const created: Heat[] = built.map((h, index) => ({
      id: `${TMP_PREFIX}${Date.now()}-${index}`,
      order: lockedHeats.length + index + 1,
      startTime: h.startTime,
      lanes: h.lanes,
      status: 'PENDING',
      startedAt: null,
      endedAt: null,
    }));
    persist([...lockedHeats, ...created], laneCount);
    setAutoOpen(false);
  }

  if (error && !heats) return <Alert>{error}</Alert>;
  if (!heats || !teams) return <Spinner />;

  const pendingHeats = heats.filter((h) => h.status === 'PENDING');

  return (
    <div className="space-y-4">
      {error && <Alert>{error}</Alert>}

      <Card
        title="Programación de series"
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {saving && <span className="text-xs text-slate-500">Guardando…</span>}
            <Button size="sm" variant="secondary" onClick={() => setAutoOpen((o) => !o)}>
              Armar automáticamente
            </Button>
            <Button size="sm" variant="secondary" onClick={drawAll} disabled={pendingHeats.length === 0}>
              🎲 Sortear todas
            </Button>
            <Button size="sm" onClick={addHeat}>
              + Agregar serie
            </Button>
          </div>
        }
      >
        <div className="grid gap-3 sm:grid-cols-[10rem_1fr] sm:items-end">
          <Field label="Cantidad de carriles" hint={`De 1 a ${MAX_LANES}`}>
            <Input
              type="number"
              min={1}
              max={MAX_LANES}
              defaultValue={laneCount}
              key={laneCount}
              onBlur={(e) => changeLaneCount(e.target.value)}
            />
          </Field>
          <p className="text-sm text-slate-600">
            Armá las series con su horario y el equipo de cada carril. Los carriles se pueden dejar sin definir y sortear
            minutos antes de largar, también desde la pestaña <strong>En vivo</strong>.
          </p>
        </div>

        {autoOpen && (
          <div className="mt-4 grid gap-3 rounded-xl bg-slate-50 p-4 ring-1 ring-slate-200 sm:grid-cols-4 sm:items-end">
            <Field label="Horario de la primera serie">
              <Input type="time" value={autoStart} onChange={(e) => setAutoStart(e.target.value)} />
            </Field>
            <Field label="Minutos entre series" hint="Duración de la posta más un margen">
              <Input type="number" min={1} value={autoGap} onChange={(e) => setAutoGap(e.target.value)} />
            </Field>
            <label className="flex items-center gap-2 pb-2 text-sm text-slate-700">
              <input type="checkbox" checked={autoKeepLanes} onChange={(e) => setAutoKeepLanes(e.target.checked)} />
              Dejar carriles para sortear
            </label>
            <Button onClick={autoArrange} disabled={teams.length === 0}>
              Armar series
            </Button>
          </div>
        )}
      </Card>

      {teams.length === 0 && <Alert tone="amber">Todavía no hay equipos armados. Armalos en la pestaña Equipos.</Alert>}

      {unassignedTeams.length > 0 && heats.length > 0 && (
        <Alert tone="amber">
          Equipos sin serie ({unassignedTeams.length}): {unassignedTeams.map((t) => t.name).join(', ')}. Un equipo sin serie
          se cronometra con inicio manual.
        </Alert>
      )}

      {heats.length === 0 && teams.length > 0 && (
        <Card>
          <p className="text-sm text-slate-600">
            Todavía no hay series. Usá <strong>Armar automáticamente</strong> para repartir los equipos o agregá una serie a mano.
          </p>
        </Card>
      )}

      {heats.map((heat, index) => {
        const locked = heat.status !== 'PENDING';
        const available = unassignedTeams;
        return (
          <Card
            key={heat.id}
            title={
              <span className="flex flex-wrap items-center gap-2">
                {heatTitle(heat, index)}
                {heat.status === 'RUNNING' && <Badge tone="green">Corriendo</Badge>}
                {heat.status === 'FINISHED' && <Badge>Finalizada</Badge>}
              </span>
            }
            actions={
              !locked ? (
                <div className="flex gap-1">
                  <Button size="sm" variant="secondary" onClick={() => moveHeat(heat.id, -1)} disabled={index === 0}>
                    ↑
                  </Button>
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => moveHeat(heat.id, 1)}
                    disabled={index === heats.length - 1}
                  >
                    ↓
                  </Button>
                  <Button size="sm" variant="ghost" className="text-rose-700" onClick={() => removeHeat(heat)}>
                    Quitar serie
                  </Button>
                </div>
              ) : undefined
            }
          >
            <div className="mb-3 grid gap-3 sm:grid-cols-[10rem_1fr]">
              <Field label="Horario">
                <Input
                  type="time"
                  disabled={locked}
                  value={heat.startTime ?? ''}
                  onChange={(e) => updateHeat(heat.id, { startTime: e.target.value || null }, false)}
                  onBlur={() => persist(heats, laneCount)}
                />
              </Field>
              <Field label="Nombre (opcional)">
                <Input
                  disabled={locked}
                  maxLength={60}
                  value={heat.name ?? ''}
                  placeholder="Ej. Serie A"
                  onChange={(e) => updateHeat(heat.id, { name: e.target.value || undefined }, false)}
                  onBlur={() => persist(heats, laneCount)}
                />
              </Field>
            </div>

            <LaneBoard
              lanes={heat.lanes}
              laneCount={laneCount}
              teams={teamInfo}
              disabled={locked}
              resetKey={heat.id}
              status={laneSaver.status[heat.id] ?? null}
              onChange={(lanes) => changeLanes(heat, lanes)}
              teamActions={(teamId) =>
                locked ? null : (
                  <>
                    {pendingHeats.length > 1 && (
                      <select
                        aria-label="Mover a otra serie"
                        className="max-w-[7rem] rounded-md border border-slate-300 bg-white px-1 text-xs"
                        value=""
                        onChange={(e) => moveTeamToHeat(heat, teamId, e.target.value)}
                      >
                        <option value="">Mover…</option>
                        {pendingHeats
                          .filter((h) => h.id !== heat.id)
                          .map((h) => (
                            <option key={h.id} value={h.id}>
                              {heatTitle(h, heats.indexOf(h))}
                            </option>
                          ))}
                      </select>
                    )}
                    <button
                      type="button"
                      aria-label="Quitar de la serie"
                      onClick={() => removeTeamFromHeat(heat, teamId)}
                      className="rounded-md px-2 py-1 text-rose-700 ring-1 ring-rose-200 hover:bg-rose-50"
                    >
                      ✕
                    </button>
                  </>
                )
              }
            />

            {!locked && (
              <div className="mt-3 flex items-center gap-2">
                <Select
                  aria-label="Agregar equipo a la serie"
                  className="max-w-xs"
                  value=""
                  disabled={available.length === 0 || heat.lanes.length >= laneCount}
                  onChange={(e) => addTeamToHeat(heat, e.target.value)}
                >
                  <option value="">
                    {heat.lanes.length >= laneCount
                      ? 'Serie completa'
                      : available.length === 0
                        ? 'No quedan equipos sin serie'
                        : '+ Agregar equipo…'}
                  </option>
                  {available.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))}
                </Select>
                <span className="text-xs text-slate-500">
                  {heat.lanes.length} de {laneCount} carriles
                </span>
              </div>
            )}
          </Card>
        );
      })}
    </div>
  );
}
