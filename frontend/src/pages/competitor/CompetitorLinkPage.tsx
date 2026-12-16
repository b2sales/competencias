import { useEffect, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { signOut } from 'aws-amplify/auth';
import type { MeStatus } from '@competencias/shared';
import { api, errorMessage, HttpError } from '../../api';
import { Alert, Button, Card, Field, Input, Select, Spinner } from '../../components/ui';
import { rememberDni, rememberedDni } from '../../session';

interface NewProfile {
  firstName: string;
  lastName: string;
  gender: 'M' | 'F' | '';
  whatsapp: string;
  trainingSchedule: string;
  time50mFreeTime: string;
}

const EMPTY_PROFILE: NewProfile = {
  firstName: '',
  lastName: '',
  gender: '',
  whatsapp: '',
  trainingSchedule: '',
  time50mFreeTime: '',
};

/**
 * Vincula la cuenta con un DNI. Si el DNI ya está en el padrón alcanza con la fecha de nacimiento;
 * si es la primera vez, se piden los datos del nadador.
 */
export function CompetitorLinkPage() {
  const navigate = useNavigate();
  const [checking, setChecking] = useState(true);
  const [email, setEmail] = useState<string | null>(null);
  const [step, setStep] = useState<'dni' | 'details'>('dni');
  const [dni, setDni] = useState(rememberedDni());
  const [known, setKnown] = useState<boolean | null>(null);
  const [birthDate, setBirthDate] = useState('');
  const [profile, setProfile] = useState<NewProfile>(EMPTY_PROFILE);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Si la cuenta ya está vinculada, no hay nada que hacer acá.
  useEffect(() => {
    api
      .get<MeStatus>('/api/me')
      .then((status) => {
        if (status.linked) navigate('/competidor', { replace: true });
        setEmail(status.email);
      })
      .catch((err) => setError(errorMessage(err)))
      .finally(() => setChecking(false));
  }, [navigate]);

  const cleanDni = dni.replace(/[\s.]/g, '');

  async function lookup(event: FormEvent) {
    event.preventDefault();
    setError(null);
    if (!/^\d{7,8}$/.test(cleanDni)) {
      setError('El DNI debe tener 7 u 8 dígitos, sin puntos');
      return;
    }
    setBusy(true);
    try {
      const result = await api.get<{ profile: unknown | null }>(`/api/public/swimmers/${cleanDni}`);
      setKnown(Boolean(result.profile));
      setStep('details');
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function link(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setBusy(true);
    try {
      await api.post<MeStatus>('/api/me/link', {
        dni: cleanDni,
        birthDate,
        ...(known
          ? {}
          : {
              profile: {
                firstName: profile.firstName,
                lastName: profile.lastName,
                gender: profile.gender || undefined,
                whatsapp: profile.whatsapp,
                trainingSchedule: profile.trainingSchedule,
                time50mFreeTime: profile.time50mFreeTime,
              },
            }),
      });
      rememberDni(cleanDni);
      navigate('/competidor', { replace: true });
    } catch (err) {
      if (err instanceof HttpError && err.status === 400 && !known) {
        setError('Completá nombre, apellido y sexo para crear tu perfil.');
      } else {
        setError(errorMessage(err));
      }
    } finally {
      setBusy(false);
    }
  }

  async function logout() {
    await signOut().catch(() => undefined);
    navigate('/competidor/ingresar', { replace: true });
  }

  if (checking) return <Spinner label="Verificando cuenta…" />;

  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-100 px-4 py-8">
      <Card className="w-full max-w-md" title="Vinculá tu cuenta con tu DNI">
        <div className="space-y-4">
          <p className="text-sm text-slate-600">
            {email ? (
              <>
                Ingresaste como <strong>{email}</strong>.{' '}
              </>
            ) : null}
            Con tu DNI vemos tu historial, tus equipos y tus próximas competencias.
          </p>
          {error && <Alert>{error}</Alert>}

          {step === 'dni' && (
            <form onSubmit={lookup} className="space-y-4">
              <Field label="DNI" hint="Sin puntos ni espacios">
                <Input inputMode="numeric" required value={dni} onChange={(e) => setDni(e.target.value)} />
              </Field>
              <Button type="submit" className="w-full" disabled={busy}>
                {busy ? 'Buscando…' : 'Continuar'}
              </Button>
            </form>
          )}

          {step === 'details' && (
            <form onSubmit={link} className="space-y-4">
              {known ? (
                <Alert tone="sky">
                  Ya estás en nuestro padrón. Para confirmar que sos vos, ingresá tu fecha de nacimiento.
                </Alert>
              ) : (
                <Alert tone="sky">
                  No tenemos ese DNI todavía. Completá tus datos para crear tu perfil de nadador.
                </Alert>
              )}
              <Field label="DNI">
                <Input value={cleanDni} disabled readOnly />
              </Field>
              <Field label="Fecha de nacimiento">
                <Input type="date" required value={birthDate} onChange={(e) => setBirthDate(e.target.value)} />
              </Field>

              {!known && (
                <>
                  <div className="grid grid-cols-2 gap-3">
                    <Field label="Nombre">
                      <Input required value={profile.firstName} onChange={(e) => setProfile({ ...profile, firstName: e.target.value })} />
                    </Field>
                    <Field label="Apellido">
                      <Input required value={profile.lastName} onChange={(e) => setProfile({ ...profile, lastName: e.target.value })} />
                    </Field>
                  </div>
                  <Field label="Sexo">
                    <Select
                      required
                      value={profile.gender}
                      onChange={(e) => setProfile({ ...profile, gender: e.target.value as 'M' | 'F' | '' })}
                    >
                      <option value="">Elegí…</option>
                      <option value="F">Femenino</option>
                      <option value="M">Masculino</option>
                    </Select>
                  </Field>
                  <Field label="WhatsApp (opcional)">
                    <Input value={profile.whatsapp} onChange={(e) => setProfile({ ...profile, whatsapp: e.target.value })} />
                  </Field>
                  <Field label="Días y horarios en que entrenás (opcional)">
                    <Input
                      value={profile.trainingSchedule}
                      onChange={(e) => setProfile({ ...profile, trainingSchedule: e.target.value })}
                    />
                  </Field>
                  <Field label="Tu mejor tiempo en 50 m libre (opcional)" hint="Ej. 28.45 o 1:05.20">
                    <Input
                      value={profile.time50mFreeTime}
                      onChange={(e) => setProfile({ ...profile, time50mFreeTime: e.target.value })}
                    />
                  </Field>
                </>
              )}

              <div className="flex gap-2">
                <Button type="button" variant="secondary" onClick={() => setStep('dni')} disabled={busy}>
                  Atrás
                </Button>
                <Button type="submit" className="flex-1" disabled={busy}>
                  {busy ? 'Vinculando…' : 'Vincular mi cuenta'}
                </Button>
              </div>
            </form>
          )}

          <button type="button" className="w-full text-center text-xs text-slate-500 underline" onClick={logout}>
            Salir
          </button>
        </div>
      </Card>
    </div>
  );
}
