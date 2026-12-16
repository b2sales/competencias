import { useSyncExternalStore } from 'react';
import { Link } from 'react-router-dom';
import { isTeacherSessionInvalid, subscribeTeacherSessionInvalid } from '../session';
import { Alert } from './ui';

/**
 * Aviso cuando el servidor rechaza la sesión del cronometrista. No borra nada: los tiempos siguen guardados
 * en el celular y se reenvían solos después de volver a ingresar (con el mismo nombre se recupera el equipo).
 */
export function SessionBanner() {
  const invalid = useSyncExternalStore(subscribeTeacherSessionInvalid, isTeacherSessionInvalid, () => false);
  if (!invalid) return null;
  return (
    <Alert tone="amber">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span>
          <strong>Tu sesión venció.</strong> Los tiempos que cargaste siguen guardados en este celular. Volvé a ingresar
          con tu nombre para seguir y reenviarlos.
        </span>
        <Link to="/profesor/ingresar" className="rounded-lg bg-white px-3 py-1.5 text-sm font-semibold ring-1 ring-amber-300">
          Volver a ingresar
        </Link>
      </div>
    </Alert>
  );
}
