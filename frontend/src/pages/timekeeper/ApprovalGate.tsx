import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import type { TimekeeperApprovalStatus } from '@competencias/shared';
import { api, errorMessage } from '../../api';
import { Alert, Button, Card, Spinner } from '../../components/ui';
import { clearTeacherSession, getTeacherSession } from '../../session';

const POLL_MS = 4_000;

/** Sesiones ya aprobadas en esta pestaña: al cambiar de pantalla no se vuelve a mostrar la espera. */
const approvedSessions = new Set<string>();

/**
 * El código de la competencia solo sirve para pedir ingreso: hasta que el organizador aprueba el nombre
 * se muestra la espera y recién después se deja ver y cronometrar.
 */
export function ApprovalGate({ children }: { children: ReactNode }) {
  const navigate = useNavigate();
  const session = getTeacherSession();
  const competitionId = session?.competitionId ?? '';
  const sessionId = session?.sessionId ?? '';
  const [status, setStatus] = useState<TimekeeperApprovalStatus | null>(
    sessionId && approvedSessions.has(sessionId) ? 'APPROVED' : null,
  );
  const [error, setError] = useState<string | null>(null);

  const check = useCallback(async () => {
    if (!competitionId) return;
    try {
      const data = await api.get<{ status: TimekeeperApprovalStatus }>(
        `/api/timekeeper/competitions/${competitionId}/approval`,
      );
      if (data.status === 'APPROVED' && sessionId) approvedSessions.add(sessionId);
      setStatus(data.status);
      setError(null);
    } catch (err) {
      setError(errorMessage(err));
    }
  }, [competitionId, sessionId]);

  useEffect(() => {
    void check();
    // Mientras no esté aprobado se sigue preguntando; una vez aprobado no hace falta.
    if (status === 'APPROVED') return;
    const timer = setInterval(() => void check(), POLL_MS);
    return () => clearInterval(timer);
  }, [check, status]);

  function logout() {
    clearTeacherSession();
    navigate('/profesor/ingresar', { replace: true });
  }

  if (status === 'APPROVED') return <>{children}</>;

  return (
    <div className="flex min-h-screen items-center justify-center bg-gradient-to-b from-brand-50 to-slate-50 px-4">
      <div className="w-full max-w-sm space-y-4">
        <img src="/logo.jpg" alt="Piletas Pacífico" className="mx-auto h-20 w-20 object-contain" />
        {error && <Alert>{error}</Alert>}
        {!status && !error && <Spinner />}
        {status === 'PENDING' && (
          <Card>
            <h1 className="text-lg font-semibold text-navy">Esperando aprobación</h1>
            <p className="mt-2 text-sm text-slate-600">
              {session ? `${session.firstName} ${session.lastName}, ` : ''}el organizador tiene que aprobar tu ingreso para que
              puedas cronometrar. Dejá esta pantalla abierta: se habilita sola.
            </p>
          </Card>
        )}
        {status === 'REVOKED' && (
          <Alert>El organizador no habilitó tu ingreso al cronometraje. Si fue un error, hablá con él.</Alert>
        )}
        <Button variant="secondary" className="w-full" onClick={logout}>
          Salir
        </Button>
      </div>
    </div>
  );
}
