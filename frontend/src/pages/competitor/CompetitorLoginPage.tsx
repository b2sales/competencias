import { useEffect, useState, type FormEvent } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import {
  confirmResetPassword,
  confirmSignUp,
  resendSignUpCode,
  resetPassword,
  signIn,
  signInWithRedirect,
  signOut,
  signUp,
} from 'aws-amplify/auth';
import { Hub } from 'aws-amplify/utils';
import { Alert, Button, Card, Field, Input } from '../../components/ui';
import { currentAccountKind } from '../../auth';
import { getConfig } from '../../config';

type Mode = 'signin' | 'signup' | 'confirm' | 'forgot' | 'reset';

const PASSWORD_HINT = 'Al menos 10 caracteres, con minúsculas y números.';

/** Traduce los errores de Cognito a mensajes claros. */
function cognitoMessage(error: unknown): string {
  const name = (error as { name?: string })?.name ?? '';
  switch (name) {
    case 'UsernameExistsException':
      return 'Ya hay una cuenta con ese mail. Ingresá o recuperá tu contraseña.';
    case 'NotAuthorizedException':
      return 'Mail o contraseña incorrectos';
    case 'UserNotFoundException':
      return 'Mail o contraseña incorrectos';
    case 'CodeMismatchException':
      return 'El código no es correcto';
    case 'ExpiredCodeException':
      return 'El código venció. Pedí uno nuevo.';
    case 'InvalidPasswordException':
      return `La contraseña no cumple los requisitos. ${PASSWORD_HINT}`;
    case 'InvalidParameterException':
      return 'Revisá los datos ingresados';
    case 'LimitExceededException':
    case 'TooManyRequestsException':
    case 'TooManyFailedAttemptsException':
      return 'Demasiados intentos. Esperá unos minutos y probá de nuevo.';
    default:
      return error instanceof Error && error.message ? error.message : 'Ocurrió un error inesperado';
  }
}

export function CompetitorLoginPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const from = (location.state as { from?: string } | null)?.from ?? '/competidor';
  const googleEnabled = (() => {
    try {
      return Boolean(getConfig().cognitoDomain);
    } catch {
      return false;
    }
  })();
  // Volviendo de Google la URL trae ?code=: Amplify intercambia el código y avisa por Hub.
  const returningFromGoogle = new URLSearchParams(location.search).has('code');

  const [mode, setMode] = useState<Mode>('signin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [password2, setPassword2] = useState('');
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [loading, setLoading] = useState(returningFromGoogle);

  // Si ya hay sesión (o termina el ingreso con Google), se pasa al panel.
  useEffect(() => {
    let active = true;
    const goIfSignedIn = () =>
      currentAccountKind().then((kind) => {
        if (!active || kind === 'none') return;
        // Organizador: al panel de administración, no al de competidor (no se vincula a un DNI).
        navigate(kind === 'organizer' ? '/admin' : from, { replace: true });
      });
    void goIfSignedIn();
    const stop = Hub.listen('auth', ({ payload }) => {
      if (payload.event === 'signInWithRedirect') void goIfSignedIn();
      if (payload.event === 'signInWithRedirect_failure') {
        setLoading(false);
        setError('No pudimos ingresar con Google. Probá de nuevo o usá tu mail y contraseña.');
      }
    });
    return () => {
      active = false;
      stop();
    };
  }, [from, navigate]);

  function switchMode(next: Mode) {
    setMode(next);
    setError(null);
    setInfo(null);
  }

  async function run(action: () => Promise<void>) {
    setError(null);
    setInfo(null);
    setLoading(true);
    try {
      await action();
    } catch (err) {
      setError(cognitoMessage(err));
    } finally {
      setLoading(false);
    }
  }

  async function doSignIn() {
    await signOut().catch(() => undefined);
    const result = await signIn({ username: email.trim(), password });
    if (result.isSignedIn) {
      const kind = await currentAccountKind({ refreshIfNoGroup: true });
      navigate(kind === 'organizer' ? '/admin' : from, { replace: true });
      return;
    }
    if (result.nextStep.signInStep === 'CONFIRM_SIGN_UP') {
      await resendSignUpCode({ username: email.trim() });
      setMode('confirm');
      setInfo('Te falta confirmar el mail. Te enviamos un código nuevo.');
      return;
    }
    setError('Tu cuenta requiere un paso adicional. Escribinos para que la revisemos.');
  }

  function submitSignIn(event: FormEvent) {
    event.preventDefault();
    void run(doSignIn);
  }

  function submitSignUp(event: FormEvent) {
    event.preventDefault();
    if (password !== password2) {
      setError('Las contraseñas no coinciden');
      return;
    }
    void run(async () => {
      await signOut().catch(() => undefined);
      await signUp({ username: email.trim(), password, options: { userAttributes: { email: email.trim() } } });
      setMode('confirm');
      setInfo(`Te enviamos un código de 6 dígitos a ${email.trim()}.`);
    });
  }

  function submitConfirm(event: FormEvent) {
    event.preventDefault();
    void run(async () => {
      await confirmSignUp({ username: email.trim(), confirmationCode: code.trim() });
      if (password) {
        await doSignIn();
      } else {
        switchMode('signin');
        setInfo('Mail confirmado. Ya podés ingresar.');
      }
    });
  }

  function submitForgot(event: FormEvent) {
    event.preventDefault();
    void run(async () => {
      await resetPassword({ username: email.trim() });
      setMode('reset');
      setCode('');
      setInfo(`Si el mail tiene cuenta, te enviamos un código a ${email.trim()}.`);
    });
  }

  function submitReset(event: FormEvent) {
    event.preventDefault();
    void run(async () => {
      await confirmResetPassword({ username: email.trim(), confirmationCode: code.trim(), newPassword: password });
      setPassword('');
      switchMode('signin');
      setInfo('Contraseña actualizada. Ya podés ingresar.');
    });
  }

  function google() {
    setError(null);
    setLoading(true);
    signInWithRedirect({ provider: 'Google' }).catch((err) => {
      setLoading(false);
      setError(cognitoMessage(err));
    });
  }

  const title =
    mode === 'signup'
      ? 'Crear cuenta de competidor'
      : mode === 'confirm'
        ? 'Confirmá tu mail'
        : mode === 'forgot' || mode === 'reset'
          ? 'Recuperar contraseña'
          : 'Ingreso de competidores';

  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-100 px-4 py-8">
      <Card className="w-full max-w-sm" title={title}>
        <div className="space-y-4">
          <div className="flex items-center gap-3">
            <img src="/logo.jpg" alt="Piletas Pacífico" className="h-10 w-10 object-contain" />
            <p className="text-sm text-slate-600">
              Seguí tus tiempos, tus equipos y las próximas competencias de Piletas Pacífico.
            </p>
          </div>

          {returningFromGoogle && loading && <Alert tone="sky">Ingresando con Google…</Alert>}
          {info && <Alert tone="green">{info}</Alert>}
          {error && <Alert>{error}</Alert>}

          {mode === 'signin' && (
            <form onSubmit={submitSignIn} className="space-y-4">
              <Field label="Mail">
                <Input type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} />
              </Field>
              <Field label="Contraseña">
                <Input
                  type="password"
                  autoComplete="current-password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
              </Field>
              <Button type="submit" className="w-full" disabled={loading}>
                {loading ? 'Ingresando…' : 'Ingresar'}
              </Button>
              <div className="flex justify-between text-sm">
                <button type="button" className="text-brand-700 underline" onClick={() => switchMode('forgot')}>
                  Olvidé mi contraseña
                </button>
                <button type="button" className="text-brand-700 underline" onClick={() => switchMode('signup')}>
                  Crear cuenta
                </button>
              </div>
            </form>
          )}

          {mode === 'signup' && (
            <form onSubmit={submitSignUp} className="space-y-4">
              <Field label="Mail">
                <Input type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} />
              </Field>
              <Field label="Contraseña" hint={PASSWORD_HINT}>
                <Input
                  type="password"
                  autoComplete="new-password"
                  required
                  minLength={10}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
              </Field>
              <Field label="Repetí la contraseña">
                <Input
                  type="password"
                  autoComplete="new-password"
                  required
                  value={password2}
                  onChange={(e) => setPassword2(e.target.value)}
                />
              </Field>
              <Button type="submit" className="w-full" disabled={loading}>
                {loading ? 'Creando…' : 'Crear cuenta'}
              </Button>
              <p className="text-center text-sm text-slate-600">
                ¿Ya tenés cuenta?{' '}
                <button type="button" className="text-brand-700 underline" onClick={() => switchMode('signin')}>
                  Ingresar
                </button>
              </p>
            </form>
          )}

          {mode === 'confirm' && (
            <form onSubmit={submitConfirm} className="space-y-4">
              <Field label="Código de 6 dígitos">
                <Input
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  required
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                />
              </Field>
              <Button type="submit" className="w-full" disabled={loading}>
                {loading ? 'Confirmando…' : 'Confirmar'}
              </Button>
              <button
                type="button"
                className="w-full text-center text-sm text-brand-700 underline"
                onClick={() =>
                  void run(async () => {
                    await resendSignUpCode({ username: email.trim() });
                    setInfo('Te enviamos un código nuevo.');
                  })
                }
              >
                Reenviar el código
              </button>
            </form>
          )}

          {mode === 'forgot' && (
            <form onSubmit={submitForgot} className="space-y-4">
              <Field label="Mail de tu cuenta">
                <Input type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} />
              </Field>
              <Button type="submit" className="w-full" disabled={loading}>
                Enviar código
              </Button>
              <button type="button" className="w-full text-center text-sm text-brand-700 underline" onClick={() => switchMode('signin')}>
                Volver
              </button>
            </form>
          )}

          {mode === 'reset' && (
            <form onSubmit={submitReset} className="space-y-4">
              <Field label="Código recibido por mail">
                <Input inputMode="numeric" autoComplete="one-time-code" required value={code} onChange={(e) => setCode(e.target.value)} />
              </Field>
              <Field label="Nueva contraseña" hint={PASSWORD_HINT}>
                <Input
                  type="password"
                  autoComplete="new-password"
                  required
                  minLength={10}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
              </Field>
              <Button type="submit" className="w-full" disabled={loading}>
                Cambiar contraseña
              </Button>
            </form>
          )}

          {googleEnabled && (mode === 'signin' || mode === 'signup') && (
            <>
              <div className="flex items-center gap-3 text-xs text-slate-400">
                <span className="h-px flex-1 bg-slate-200" />o<span className="h-px flex-1 bg-slate-200" />
              </div>
              <Button type="button" variant="secondary" className="w-full" onClick={google} disabled={loading}>
                Continuar con Google
              </Button>
            </>
          )}

          <p className="text-center text-xs text-slate-500">
            ¿Sos organizador?{' '}
            <Link className="text-brand-700 underline" to="/admin/login">
              Ingresá al panel
            </Link>
          </p>
        </div>
      </Card>
    </div>
  );
}
