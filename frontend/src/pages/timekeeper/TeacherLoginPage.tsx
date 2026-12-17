import { useState, type FormEvent } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { api, errorMessage } from '../../api';
import { Alert, Button, Card, Field, Input } from '../../components/ui';
import { rememberedTimekeeperName, saveTeacherSession } from '../../session';

interface LoginResponse {
  token: string;
  expiresAt: number;
  timekeeper: { firstName: string; lastName: string; sessionId: string };
  competition: { id: string; name: string; external?: boolean };
}

/**
 * Ingreso del cronometrista: código de la competencia + nombre y apellido.
 * No hay cuentas ni mails: el nombre queda registrado junto a los tiempos que tome.
 */
export function TeacherLoginPage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const remembered = rememberedTimekeeperName();
  // El link que comparte el organizador trae el código: solo falta el nombre.
  const linkedCode = searchParams.get('codigo') ?? '';
  const [code, setCode] = useState(linkedCode);
  const [firstName, setFirstName] = useState(remembered.firstName);
  const [lastName, setLastName] = useState(remembered.lastName);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const data = await api.post<LoginResponse>('/api/teacher-auth/login', {
        code: code.trim(),
        firstName: firstName.trim(),
        lastName: lastName.trim(),
      });
      saveTeacherSession({
        token: data.token,
        expiresAt: data.expiresAt,
        firstName: data.timekeeper.firstName,
        lastName: data.timekeeper.lastName,
        sessionId: data.timekeeper.sessionId,
        competitionId: data.competition.id,
        competitionName: data.competition.name,
      });
      // En una competencia externa se va directo a elegir los equipos a cronometrar.
      navigate(data.competition.external ? `/profesor/competencias/${data.competition.id}/equipos` : '/profesor', { replace: true });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-gradient-to-b from-brand-50 to-slate-50 px-4">
      <div className="w-full max-w-sm">
        <img src="/logo.jpg" alt="Piletas Pacífico" className="mx-auto mb-3 h-20 w-20 object-contain" />
        <h1 className="mb-1 text-center text-2xl font-bold text-navy">Cronometraje</h1>
        <p className="mb-6 text-center text-sm text-slate-500">
          {linkedCode ? 'Ingresá tu nombre para empezar a cronometrar' : 'Ingresá con el código de la competencia'}
        </p>

        <Card>
          <form onSubmit={submit} className="space-y-4">
            {error && <Alert>{error}</Alert>}
            <Field label="Código de la competencia" hint="Te lo da el organizador. No distingue mayúsculas de minúsculas.">
              <Input
                autoCapitalize="characters"
                autoCorrect="off"
                autoComplete="off"
                spellCheck={false}
                maxLength={12}
                required
                className="text-center font-mono text-2xl uppercase tracking-widest"
                value={code}
                onChange={(e) => setCode(e.target.value)}
              />
            </Field>
            <Field label="Nombre">
              <Input autoComplete="given-name" required minLength={2} value={firstName} onChange={(e) => setFirstName(e.target.value)} />
            </Field>
            <Field label="Apellido" hint="Queda registrado junto a los tiempos que tomes.">
              <Input autoComplete="family-name" required minLength={2} value={lastName} onChange={(e) => setLastName(e.target.value)} />
            </Field>
            <Button type="submit" size="lg" className="w-full" disabled={busy}>
              {busy ? 'Ingresando…' : 'Ingresar'}
            </Button>
          </form>
        </Card>
      </div>
    </div>
  );
}
