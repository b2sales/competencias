import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, errorMessage } from '../../api';
import { Alert, Button, Card, Field, Input } from '../../components/ui';
import { saveTeacherSession, type TeacherSession } from '../../session';

/** Ingreso del profesor cronometrista: mail + código de 6 dígitos, sin contraseña. */
export function TeacherLoginPage() {
  const navigate = useNavigate();
  const [step, setStep] = useState<'email' | 'code'>('email');
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function requestCode(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const data = await api.post<{ message: string }>('/api/teacher-auth/request-code', { email: email.trim() });
      setMessage(data.message);
      setStep('code');
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function verifyCode(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const data = await api.post<{ token: string; expiresAt: number; teacher: { firstName: string; lastName: string } }>(
        '/api/teacher-auth/verify-code',
        { email: email.trim(), code: code.trim() },
      );
      const session: TeacherSession = {
        token: data.token,
        expiresAt: data.expiresAt,
        firstName: data.teacher.firstName,
        lastName: data.teacher.lastName,
      };
      saveTeacherSession(session);
      navigate('/profesor', { replace: true });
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
        <p className="mb-6 text-center text-sm text-slate-500">Ingreso para profesores</p>

        <Card>
          {error && <Alert>{error}</Alert>}
          {message && step === 'code' && <Alert tone="sky">{message}</Alert>}

          {step === 'email' && (
            <form onSubmit={requestCode} className="space-y-4">
              <Field label="Tu mail" hint="Te enviamos un código de 6 dígitos. No necesitás contraseña.">
                <Input type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
              </Field>
              <Button type="submit" size="lg" className="w-full" disabled={busy}>
                {busy ? 'Enviando…' : 'Enviarme el código'}
              </Button>
            </form>
          )}

          {step === 'code' && (
            <form onSubmit={verifyCode} className="space-y-4">
              <Field label="Código de 6 dígitos" hint="Vence a los 15 minutos. Si no llega, revisá spam o pedí otro.">
                <Input
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={6}
                  pattern="\d{6}"
                  required
                  className="text-center font-mono text-2xl tracking-[0.4em]"
                  value={code}
                  onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
                />
              </Field>
              <Button type="submit" size="lg" className="w-full" disabled={busy || code.length !== 6}>
                {busy ? 'Verificando…' : 'Ingresar'}
              </Button>
              <button
                type="button"
                className="w-full text-center text-sm text-slate-500 underline"
                onClick={() => {
                  setStep('email');
                  setCode('');
                  setError(null);
                }}
              >
                Usar otro mail
              </button>
            </form>
          )}
        </Card>
      </div>
    </div>
  );
}
