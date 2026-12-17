import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api, errorMessage } from '../../api';
import { Alert, Button, Spinner } from '../../components/ui';
import { SessionBanner } from '../../components/SessionBanner';
import { usePolling, useThrottledCallback, useWakeLock } from '../../hooks';
import { useRealtime } from '../../realtime';
import { TeacherTeamGate, teacherPaths } from './StopwatchPage';
import type { ViewPayload } from './types';

const ASSIGNMENTS_POLL_MS = 5_000;
const VIEW_POLL_MS = 30_000;

/**
 * "Mis carriles": todos los equipos que el organizador le asignó a este cronometrista, uno al lado del otro,
 * cada uno con su reloj y su botón "Llegó". Cada carril sigue siendo un equipo con su propia reserva y su propio
 * guardado, así que lo que se carga acá es idéntico a cronometrar cada equipo por separado.
 */
export function MyLanesPage() {
  const { id = '' } = useParams();
  const paths = useMemo(() => teacherPaths(id), [id]);
  const [view, setView] = useState<ViewPayload | null>(null);
  const [teamIds, setTeamIds] = useState<string[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [expanded, setExpanded] = useState<string | null>(null);
  const [version, setVersion] = useState(0);
  const wake = useWakeLock(true);

  const loadView = useCallback(async () => {
    try {
      setView(await api.get<ViewPayload>(paths.view));
      setError(null);
    } catch (err) {
      setError(errorMessage(err));
    }
  }, [paths.view]);

  const loadAssignments = useCallback(async () => {
    try {
      const data = await api.get<{ teamIds: string[] }>(`${paths.view}/approval`);
      setTeamIds((current) => {
        const next = data.teamIds;
        return current && current.length === next.length && current.every((t, i) => t === next[i]) ? current : next;
      });
    } catch {
      // Se conserva la última lista; el resto de la pantalla ya muestra el error si hace falta.
    }
  }, [paths.view]);

  const refreshView = useThrottledCallback(loadView, 1000);
  const refreshAssignments = useThrottledCallback(loadAssignments, 1000);

  // Un solo WebSocket para todos los carriles; cada aviso se reparte a cada tarjeta con `version`.
  const { connected } = useRealtime({
    competitionId: id,
    role: 'timekeeper',
    onMessage: (message) => {
      setVersion((v) => v + 1);
      if (message.type === 'heat') refreshView();
      if (message.type === 'locks') refreshAssignments();
    },
    onConnected: () => {
      refreshView();
      refreshAssignments();
    },
  });

  usePolling(refreshAssignments, ASSIGNMENTS_POLL_MS);
  usePolling(refreshView, VIEW_POLL_MS);

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 100);
    return () => clearInterval(timer);
  }, []);

  const lanes = useMemo(() => {
    if (!view || !teamIds) return [];
    const wanted = new Set(teamIds);
    return view.teams
      .filter((team) => wanted.has(team.id))
      .sort(
        (a, b) =>
          (a.schedule?.order ?? 9999) - (b.schedule?.order ?? 9999) ||
          (a.schedule?.lane ?? 99) - (b.schedule?.lane ?? 99) ||
          a.name.localeCompare(b.name),
      );
  }, [view, teamIds]);

  // Si el detalle abierto ya no es uno de mis carriles (el organizador lo reasignó), se vuelve a la lista.
  useEffect(() => {
    if (expanded && !lanes.some((team) => team.id === expanded)) setExpanded(null);
  }, [expanded, lanes]);

  const shared = useMemo(() => ({ connected, version }), [connected, version]);

  return (
    <div className="mx-auto max-w-xl space-y-3 p-3">
      <div className="flex items-center justify-between gap-3">
        <Link to="/profesor" className="text-sm text-brand-700 hover:underline">
          ← Volver
        </Link>
        <p className="truncate text-sm text-slate-500">{view?.competition.name ?? ''}</p>
      </div>
      <SessionBanner />
      {error && <Alert>{error}</Alert>}
      {!wake.supported && (
        <Alert tone="amber">
          Este navegador no puede mantener la pantalla encendida: desactivá el bloqueo automático para no perder los carriles.
        </Alert>
      )}

      {(!view || !teamIds) && !error && <Spinner />}

      {view && teamIds && lanes.length === 0 && (
        <Alert tone="amber">
          No tenés carriles asignados. Pedile al organizador que te asigne los equipos que vas a cronometrar, o elegí uno desde
          la lista.
        </Alert>
      )}

      {view && lanes.length > 0 && (
        <>
          <div className="flex items-center justify-between">
            <h1 className="text-lg font-bold text-slate-900">Mis carriles ({lanes.length})</h1>
            <span className={`text-xs font-medium ${connected ? 'text-emerald-600' : 'text-amber-600'}`}>
              {connected ? '● En vivo' : '● Actualizando…'}
            </span>
          </div>
          {expanded && (
            <Button variant="secondary" className="w-full" onClick={() => setExpanded(null)}>
              ← Volver a todos los carriles
            </Button>
          )}
          {lanes.map((team) => (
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
                sharedRealtime={shared}
              />
            </div>
          ))}
        </>
      )}
    </div>
  );
}
