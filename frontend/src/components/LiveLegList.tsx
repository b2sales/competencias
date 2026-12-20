import { formatSwimTime, type LiveBoardLeg } from '@competencias/shared';

/** Pasadas de un equipo, la más reciente arriba. */
export function LiveLegList({ legs }: { legs: LiveBoardLeg[] | undefined }) {
  if (!legs || legs.length === 0) return null;
  const newestFirst = [...legs].reverse();
  return (
    <ol className="mt-2 max-h-48 space-y-1 overflow-y-auto text-xs text-slate-600">
      {newestFirst.map((leg) => (
        <li key={leg.legNumber} className="flex justify-between gap-2">
          <span className="min-w-0 truncate">
            {leg.legNumber}. {leg.swimmerName} · {leg.distanceMeters} m
          </span>
          <span className="shrink-0 font-mono tabular-nums">{formatSwimTime(leg.timeMs)}</span>
        </li>
      ))}
    </ol>
  );
}
