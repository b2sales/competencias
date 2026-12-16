import { useCallback, useEffect, useRef, useState } from 'react';

/** Ejecuta `callback` ya y cada `intervalMs` (si `enabled`), siempre con la versión más nueva de la función. */
export function usePolling(callback: () => void | Promise<void>, intervalMs: number, enabled = true): void {
  const ref = useRef(callback);
  ref.current = callback;
  useEffect(() => {
    if (!enabled) return;
    void ref.current();
    const timer = setInterval(() => void ref.current(), intervalMs);
    return () => clearInterval(timer);
  }, [intervalMs, enabled]);
}

/**
 * Devuelve una función que dispara `callback` a lo sumo una vez por `waitMs`,
 * y siempre una vez más al final (para no perder el último aviso de una ráfaga).
 */
export function useThrottledCallback(callback: () => void | Promise<void>, waitMs: number): () => void {
  const ref = useRef(callback);
  ref.current = callback;
  const state = useRef<{ last: number; timer: ReturnType<typeof setTimeout> | null }>({ last: 0, timer: null });

  useEffect(() => {
    const current = state.current;
    return () => {
      if (current.timer) clearTimeout(current.timer);
    };
  }, []);

  return useCallback(() => {
    const s = state.current;
    const run = () => {
      s.last = Date.now();
      s.timer = null;
      void ref.current();
    };
    const elapsed = Date.now() - s.last;
    if (elapsed >= waitMs) {
      if (s.timer) clearTimeout(s.timer);
      run();
    } else if (!s.timer) {
      s.timer = setTimeout(run, waitMs - elapsed);
    }
  }, [waitMs]);
}

interface WakeLockSentinelLike {
  released: boolean;
  release(): Promise<void>;
  addEventListener(type: 'release', listener: () => void): void;
}

/**
 * Mantiene la pantalla encendida mientras `enabled` (celular del cronometrista, panel en vivo, monitor).
 * Si el navegador no lo permite, `supported` queda en false para avisar al usuario.
 */
export function useWakeLock(enabled: boolean): { supported: boolean; active: boolean } {
  const supported = typeof navigator !== 'undefined' && 'wakeLock' in navigator;
  const [active, setActive] = useState(false);

  useEffect(() => {
    if (!enabled || !supported) {
      setActive(false);
      return;
    }
    let sentinel: WakeLockSentinelLike | null = null;
    let cancelled = false;

    async function acquire() {
      if (cancelled || document.visibilityState !== 'visible') return;
      try {
        const lock = await (navigator as unknown as {
          wakeLock: { request(type: 'screen'): Promise<WakeLockSentinelLike> };
        }).wakeLock.request('screen');
        if (cancelled) {
          void lock.release();
          return;
        }
        sentinel = lock;
        setActive(true);
        lock.addEventListener('release', () => setActive(false));
      } catch {
        setActive(false);
      }
    }

    const onVisible = () => {
      if (document.visibilityState === 'visible' && (!sentinel || sentinel.released)) void acquire();
    };
    void acquire();
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', onVisible);
      if (sentinel && !sentinel.released) void sentinel.release();
    };
  }, [enabled, supported]);

  return { supported, active };
}
