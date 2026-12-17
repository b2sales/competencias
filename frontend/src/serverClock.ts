/**
 * Reloj del servidor. Los celulares, el panel y el monitor no tienen la hora igual, así que todo lo que
 * depende de la largada de una serie (`startedAt`, hora del servidor) se calcula con este desfase.
 *
 * Cada respuesta de la API que trae `serverNow` aporta una muestra. Se conserva la de menor demora de red
 * (la más precisa) y se vuelve a calibrar cada tanto.
 */

const RECALIBRATE_AFTER_MS = 5 * 60_000;
/** Cambios menores a esto se ignoran para que el reloj en pantalla no "tiemble". */
const MIN_ADJUST_MS = 20;

export class ServerClock {
  private offsetMs = 0;
  private bestRttMs = Number.POSITIVE_INFINITY;
  private bestAt = 0;
  private synced = false;

  /** Agrega una muestra: la hora del servidor, cuándo se mandó el pedido y cuándo llegó la respuesta. */
  sample(serverNow: number, sentAt: number, receivedAt: number): void {
    const rtt = Math.max(0, receivedAt - sentAt);
    // El servidor midió la hora más o menos a mitad de camino.
    // Entero: los tiempos que se mandan al servidor se derivan de este desfase y deben ser milisegundos enteros.
    const offset = Math.round(serverNow - (sentAt + rtt / 2));
    const stale = receivedAt - this.bestAt > RECALIBRATE_AFTER_MS;
    if (this.synced && !stale && rtt >= this.bestRttMs) return;
    if (!this.synced || Math.abs(offset - this.offsetMs) > MIN_ADJUST_MS) this.offsetMs = offset;
    this.bestRttMs = rtt;
    this.bestAt = receivedAt;
    this.synced = true;
  }

  /** Diferencia (servidor menos este dispositivo) en ms. */
  get offset(): number {
    return this.offsetMs;
  }

  get isSynced(): boolean {
    return this.synced;
  }

  /** Hora actual del servidor según este dispositivo. */
  now(): number {
    return Date.now() + this.offsetMs;
  }

  /** Pasa una hora del servidor al reloj de este dispositivo. */
  toLocal(serverTime: number): number {
    return serverTime - this.offsetMs;
  }
}

/** Un único reloj por pestaña. */
export const serverClock = new ServerClock();
