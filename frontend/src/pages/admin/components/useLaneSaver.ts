import { useCallback, useRef, useState } from 'react';
import type { HeatLane } from '@competencias/shared';
import { api, errorMessage } from '../../../api';

export type SaveStatus = 'saving' | 'saved' | 'error';

/**
 * Guarda los carriles de una serie en cuanto cambian (PUT .../heats/:id/lanes), en orden y sin pisar.
 * Mientras haya guardados en curso `isBusy()` es true: quien recarga datos por avisos del servidor debe
 * esperar, así una respuesta vieja no deshace un cambio recién hecho.
 */
export function useLaneSaver(competitionId: string, onError: (message: string) => void, onResync: () => void) {
  const [status, setStatus] = useState<Record<string, SaveStatus>>({});
  const chains = useRef<Record<string, Promise<void>>>({});
  const pending = useRef(0);

  const save = useCallback(
    (heatId: string, lanes: HeatLane[]) => {
      setStatus((s) => ({ ...s, [heatId]: 'saving' }));
      pending.current += 1;
      const previous = chains.current[heatId] ?? Promise.resolve();
      chains.current[heatId] = previous
        .then(() =>
          api.put(`/api/competitions/${competitionId}/heats/${heatId}/lanes`, {
            lanes: lanes.map((l) => ({ teamId: l.teamId, lane: l.lane })),
          }),
        )
        .then(() => {
          setStatus((s) => ({ ...s, [heatId]: 'saved' }));
        })
        .catch((err) => {
          setStatus((s) => ({ ...s, [heatId]: 'error' }));
          onError(errorMessage(err));
          onResync();
        })
        .finally(() => {
          pending.current -= 1;
        });
    },
    [competitionId, onError, onResync],
  );

  const isBusy = useCallback(() => pending.current > 0, []);
  return { status, save, isBusy };
}
