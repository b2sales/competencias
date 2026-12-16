import { useEffect, useRef, useState } from 'react';
import type { RealtimeMessage } from '@competencias/shared';
import { api } from './api';
import { getConfig } from './config';

/** API Gateway corta las conexiones sin actividad a los 10 minutos: se manda un ping antes. */
const PING_EVERY_MS = 5 * 60_000;
const MAX_RETRY_MS = 30_000;

/** Cada cuánto se consulta cuando el WebSocket funciona (respaldo) y cuando no. */
export const POLL_CONNECTED_MS = 12_000;
export const POLL_DISCONNECTED_MS = 2_500;

export type RealtimeRole = 'organizer' | 'timekeeper' | 'competitor' | 'viewer';

interface Options {
  competitionId: string;
  role: RealtimeRole;
  onMessage: (message: RealtimeMessage) => void;
  /** Se llama cada vez que se (re)conecta, para volver a pedir los datos y no perder cambios. */
  onConnected?: () => void;
  enabled?: boolean;
}

/**
 * Conexión WebSocket con avisos de cambios. Pide un ticket de un solo uso, se conecta y se reconecta sola
 * con espera creciente (API Gateway corta todas las conexiones a las 2 horas). Si el WebSocket no está
 * configurado o no se puede abrir, `connected` queda en false y quien la usa vuelve a consultar seguido.
 */
export function useRealtime({ competitionId, role, onMessage, onConnected, enabled = true }: Options): {
  connected: boolean;
} {
  const [connected, setConnected] = useState(false);
  const messageRef = useRef(onMessage);
  const connectedRef = useRef(onConnected);
  messageRef.current = onMessage;
  connectedRef.current = onConnected;

  useEffect(() => {
    let wsUrl: string | undefined;
    try {
      wsUrl = getConfig().wsUrl;
    } catch {
      wsUrl = undefined;
    }
    if (!wsUrl || !enabled || !competitionId) return;

    const ticketPath =
      role === 'organizer'
        ? `/api/competitions/${competitionId}/ws-ticket`
        : role === 'competitor'
          ? `/api/me/competitions/${competitionId}/ws-ticket`
          : role === 'viewer'
            ? `/api/public/competitions/${competitionId}/ws-ticket`
            : `/api/timekeeper/competitions/${competitionId}/ws-ticket`;

    let closed = false;
    let socket: WebSocket | null = null;
    let pingTimer: ReturnType<typeof setInterval> | null = null;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    let attempt = 0;
    let connecting = false;

    function stopPing() {
      if (pingTimer) clearInterval(pingTimer);
      pingTimer = null;
    }

    function scheduleRetry() {
      if (closed || retryTimer) return;
      const delay = Math.min(MAX_RETRY_MS, 1000 * 2 ** attempt) + Math.random() * 500;
      attempt += 1;
      retryTimer = setTimeout(() => {
        retryTimer = null;
        void connect();
      }, delay);
    }

    async function connect() {
      if (closed || connecting || (socket && socket.readyState <= WebSocket.OPEN)) return;
      connecting = true;
      try {
        const { ticket } = await api.post<{ ticket: string }>(ticketPath);
        if (closed) return;
        const ws = new WebSocket(`${wsUrl}?ticket=${encodeURIComponent(ticket)}`);
        socket = ws;
        ws.onopen = () => {
          attempt = 0;
          setConnected(true);
          stopPing();
          pingTimer = setInterval(() => {
            if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ action: 'ping' }));
          }, PING_EVERY_MS);
          connectedRef.current?.();
        };
        ws.onmessage = (event) => {
          try {
            messageRef.current(JSON.parse(String(event.data)) as RealtimeMessage);
          } catch {
            // Mensaje que no entendemos: se ignora.
          }
        };
        ws.onclose = () => {
          if (socket === ws) socket = null;
          stopPing();
          setConnected(false);
          scheduleRetry();
        };
        ws.onerror = () => ws.close();
      } catch {
        scheduleRetry();
      } finally {
        connecting = false;
      }
    }

    // Al volver a la pantalla o recuperar la señal se reintenta enseguida (el celular pudo cortar el socket).
    const wake = () => {
      if (document.visibilityState === 'hidden') return;
      if (!socket || socket.readyState > WebSocket.OPEN) {
        if (retryTimer) {
          clearTimeout(retryTimer);
          retryTimer = null;
        }
        void connect();
      }
    };
    document.addEventListener('visibilitychange', wake);
    window.addEventListener('online', wake);

    void connect();

    return () => {
      closed = true;
      document.removeEventListener('visibilitychange', wake);
      window.removeEventListener('online', wake);
      stopPing();
      if (retryTimer) clearTimeout(retryTimer);
      if (socket) socket.close();
      setConnected(false);
    };
  }, [competitionId, role, enabled]);

  return { connected };
}
