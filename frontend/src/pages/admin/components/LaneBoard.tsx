import { useEffect, useRef, useState, type DragEvent, type ReactNode } from 'react';
import {
  assignLane,
  drawLanes,
  laneNumbers,
  secureRandom,
  shiftLane,
  type HeatLane,
} from '@competencias/shared';
import { Button } from '../../../components/ui';

export interface LaneTeamInfo {
  name: string;
  detail?: string;
}

interface Props {
  lanes: HeatLane[];
  laneCount: number;
  teams: Map<string, LaneTeamInfo>;
  /** Serie ya largada: solo se mira. */
  disabled?: boolean;
  /** Se llama con los carriles nuevos después de cada cambio (tocar, arrastrar, subir/bajar o sortear). */
  onChange: (next: HeatLane[]) => void;
  /** Cambia cuando se pasa a otra serie, para empezar un historial nuevo. */
  resetKey?: string;
  status?: 'saving' | 'saved' | 'error' | null;
  /** Botones extra por equipo (por ejemplo, quitar de la serie). */
  teamActions?: (teamId: string) => ReactNode;
}

const DRAW_STEPS = 8;
const DRAW_STEP_MS = 90;

/**
 * Tablero de carriles de una serie. Pensado para cambiar rápido, incluso minutos antes de largar:
 * - tocar un equipo y después tocar un carril lo mueve (si está ocupado, se intercambian);
 * - arrastrar y soltar en escritorio;
 * - flechas para correr un carril;
 * - "Sortear carriles" mezcla al azar con una animación corta y se puede repetir.
 */
export function LaneBoard({ lanes, laneCount, teams, disabled, onChange, resetKey, status, teamActions }: Props) {
  const [selected, setSelected] = useState<string | null>(null);
  const [dragging, setDragging] = useState<string | null>(null);
  const [preview, setPreview] = useState<HeatLane[] | null>(null);
  const [history, setHistory] = useState<HeatLane[][]>([]);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => {
    setSelected(null);
    setHistory([]);
    setPreview(null);
  }, [resetKey]);

  useEffect(
    () => () => {
      if (timer.current) clearInterval(timer.current);
    },
    [],
  );

  const shown = preview ?? lanes;
  const unassigned = shown.filter((entry) => entry.lane === null);
  const unassignedCount = lanes.filter((entry) => entry.lane === null).length;
  const assignedCount = lanes.length - unassignedCount;
  const drawing = preview !== null;

  function apply(next: HeatLane[]) {
    if (next === lanes) return;
    setHistory((h) => [...h.slice(-19), lanes]);
    onChange(next);
  }

  function move(teamId: string, lane: number | null) {
    if (disabled || drawing) return;
    apply(assignLane(lanes, teamId, lane, laneCount));
    setSelected(null);
  }

  function shift(teamId: string, direction: -1 | 1) {
    if (disabled || drawing) return;
    apply(shiftLane(lanes, teamId, direction, laneCount));
  }

  function undo() {
    const previous = history[history.length - 1];
    if (!previous || disabled || drawing) return;
    setHistory((h) => h.slice(0, -1));
    onChange(previous);
  }

  function draw(onlyUnassigned: boolean) {
    if (disabled || drawing || lanes.length === 0) return;
    const finalLanes = drawLanes(lanes, laneCount, secureRandom, { onlyUnassigned });
    let step = 0;
    setSelected(null);
    timer.current = setInterval(() => {
      step += 1;
      if (step >= DRAW_STEPS) {
        if (timer.current) clearInterval(timer.current);
        timer.current = null;
        setPreview(null);
        apply(finalLanes);
        return;
      }
      setPreview(drawLanes(lanes, laneCount, secureRandom, { onlyUnassigned }));
    }, DRAW_STEP_MS);
    setPreview(drawLanes(lanes, laneCount, secureRandom, { onlyUnassigned }));
  }

  function onLaneClick(lane: number | null) {
    if (selected) move(selected, lane);
  }

  function teamChip(teamId: string, lane: number | null) {
    const info = teams.get(teamId);
    const isSelected = selected === teamId;
    return (
      <div
        key={teamId}
        draggable={!disabled && !drawing}
        onDragStart={(e) => {
          setDragging(teamId);
          e.dataTransfer.effectAllowed = 'move';
          e.dataTransfer.setData('text/plain', teamId);
        }}
        onDragEnd={() => setDragging(null)}
        className={`flex min-w-0 flex-1 items-center gap-2 rounded-lg px-3 py-2 ring-1 transition ${
          isSelected ? 'bg-brand-100 ring-2 ring-brand-500' : 'bg-white ring-slate-200'
        } ${dragging === teamId ? 'opacity-50' : ''} ${disabled ? '' : 'cursor-pointer'}`}
        onClick={(e) => {
          e.stopPropagation();
          if (disabled || drawing) return;
          setSelected(isSelected ? null : teamId);
        }}
      >
        <div className="min-w-0 flex-1">
          <p className="truncate font-semibold text-slate-900">{info?.name ?? 'Equipo'}</p>
          {info?.detail && <p className="truncate text-xs text-slate-500">{info.detail}</p>}
        </div>
        {!disabled && (
          <div className="flex shrink-0 gap-1" onClick={(e) => e.stopPropagation()}>
            <button
              type="button"
              aria-label="Subir un carril"
              disabled={drawing || (lane !== null && lane <= 1)}
              onClick={() => shift(teamId, -1)}
              className="rounded-md px-2 py-1 text-slate-600 ring-1 ring-slate-300 hover:bg-slate-50 disabled:opacity-30"
            >
              ↑
            </button>
            <button
              type="button"
              aria-label="Bajar un carril"
              disabled={drawing || (lane !== null && lane >= laneCount)}
              onClick={() => shift(teamId, 1)}
              className="rounded-md px-2 py-1 text-slate-600 ring-1 ring-slate-300 hover:bg-slate-50 disabled:opacity-30"
            >
              ↓
            </button>
            {teamActions?.(teamId)}
          </div>
        )}
      </div>
    );
  }

  function dropProps(lane: number | null) {
    if (disabled) return {};
    return {
      onDragOver: (e: DragEvent) => {
        e.preventDefault();
        e.dataTransfer.dropEffect = 'move';
      },
      onDrop: (e: DragEvent) => {
        e.preventDefault();
        const teamId = e.dataTransfer.getData('text/plain') || dragging;
        setDragging(null);
        if (teamId) move(teamId, lane);
      },
    };
  }

  return (
    <div className="space-y-3">
      {!disabled && (
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" onClick={() => draw(false)} disabled={drawing || lanes.length === 0}>
            🎲 Sortear carriles
          </Button>
          {unassignedCount > 0 && assignedCount > 0 && (
            <Button size="sm" variant="secondary" onClick={() => draw(true)} disabled={drawing}>
              Sortear los que faltan
            </Button>
          )}
          <Button size="sm" variant="ghost" onClick={undo} disabled={history.length === 0 || drawing}>
            Deshacer
          </Button>
          <span className="text-xs text-slate-500">
            {selected ? 'Tocá el carril donde va el equipo' : 'Tocá un equipo y después un carril, o arrastralo'}
          </span>
          {status && (
            <span
              className={`ml-auto text-xs font-medium ${
                status === 'error' ? 'text-rose-600' : status === 'saving' ? 'text-slate-500' : 'text-emerald-600'
              }`}
            >
              {status === 'saving' ? 'Guardando…' : status === 'saved' ? 'Guardado' : 'No se pudo guardar'}
            </span>
          )}
        </div>
      )}

      <ul className={`space-y-1.5 ${drawing ? 'animate-pulse' : ''}`}>
        {laneNumbers(laneCount).map((lane) => {
          const entry = shown.find((e) => e.lane === lane);
          return (
            <li
              key={lane}
              {...dropProps(lane)}
              onClick={() => onLaneClick(lane)}
              className={`flex items-center gap-3 rounded-xl p-1.5 ring-1 ${
                selected && !entry ? 'bg-brand-50 ring-brand-300' : 'bg-slate-50 ring-slate-200'
              } ${selected ? 'cursor-pointer' : ''}`}
            >
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-slate-800 text-lg font-bold text-white">
                {lane}
              </span>
              {entry ? (
                teamChip(entry.teamId, lane)
              ) : (
                <span className="flex-1 px-2 text-sm text-slate-400">Libre</span>
              )}
            </li>
          );
        })}
      </ul>

      {(unassigned.length > 0 || selected) && (
        <div
          {...dropProps(null)}
          onClick={() => onLaneClick(null)}
          className={`space-y-1.5 rounded-xl border border-dashed p-2 ${
            selected ? 'cursor-pointer border-brand-400 bg-brand-50' : 'border-amber-300 bg-amber-50'
          }`}
        >
          <p className="text-xs font-semibold uppercase tracking-wide text-amber-800">Sin carril (a sortear)</p>
          {unassigned.length === 0 && <p className="text-xs text-slate-500">Soltá acá para dejar sin carril</p>}
          {unassigned.map((entry) => (
            <div key={entry.teamId} className="flex items-center gap-2">
              {teamChip(entry.teamId, null)}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
