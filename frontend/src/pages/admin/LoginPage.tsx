import { useState, type FormEvent } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { signIn, signOut } from 'aws-amplify/auth';
import { Alert, Button, Card, Field, Input } from '../../components/ui';
import { errorMessage } from '../../api';

export function LoginPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const from = (location.state as { from?: string } | null)?.from ?? '/admin/competencias';
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setLoading(true);
    try {
      await signOut().catch(() => undefined);
      const result = await signIn({ username: email.trim(), password });
      if (result.nextStep.signInStep !== 'DONE') {
        setError('Tu cuenta requiere un paso adicional. Pedile al administrador que la revise.');
        return;
      }
      navigate(from, { replace: true });
    } catch (err) {
      setError(errorMessage(err) === 'Incorrect username or password.' ? 'Mail o contraseña incorrectos' : 'No pudimos iniciar sesión. Revisá tus datos.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-100 px-4">
      <Card className="w-full max-w-sm" title="Ingreso de organizadores">
        <form onSubmit={submit} className="space-y-4">
          <Field label="Mail">
            <Input type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} />
          </Field>
          <Field label="Contraseña">
            <Input type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
          </Field>
          {error && <Alert>{error}</Alert>}
          <Button type="submit" className="w-full" disabled={loading}>
            {loading ? 'Ingresando…' : 'Ingresar'}
          </Button>
          <Link
            to="/competidor/ingresar"
            className="block rounded-lg border border-brand-200 bg-brand-50 px-3 py-2 text-center text-sm font-medium text-brand-800 hover:bg-brand-100"
          >
            Soy competidor: ingresar o crear mi cuenta
          </Link>
          <p className="text-center text-xs text-slate-500">
            Las cuentas de organizador las crea el administrador. Si sos cronometrista, ingresá con el código de la competencia desde{' '}
            <a className="text-brand-700 underline" href="/profesor/ingresar">
              /profesor/ingresar
            </a>
            .
          </p>
        </form>
      </Card>
    </div>
  );
}
