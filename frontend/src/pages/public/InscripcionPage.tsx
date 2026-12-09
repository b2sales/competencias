import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from 'react';
import { useParams } from 'react-router-dom';
import { computeAge, findAgeCategory, formatSwimTime, type Competition, type Registration } from '@competencias/shared';
import { api, errorMessage, HttpError } from '../../api';
import { Alert, Button, Card, Field, Input, Select, Spinner, Textarea } from '../../components/ui';
import { sanitizePosterHtml } from '../../lib/sanitize';
import { formatDate, typeLabel } from '../../format';
import { rememberDni, rememberedDni } from '../../session';

interface PublicCompetition extends Omit<Competition, 'timekeeperIds'> {}

interface FormState {
  dni: string;
  firstName: string;
  lastName: string;
  gender: 'M' | 'F' | '';
  birthDate: string;
  whatsapp: string;
  trainingSchedule: string;
  time50mFreeTime: string;
  selectedEventIds: string[];
}

const EMPTY_FORM: FormState = {
  dni: '',
  firstName: '',
  lastName: '',
  gender: '',
  birthDate: '',
  whatsapp: '',
  trainingSchedule: '',
  time50mFreeTime: '',
  selectedEventIds: [],
};

export function InscripcionPage() {
  const { id = '' } = useParams();
  const [competition, setCompetition] = useState<PublicCompetition | null>(null);
  const [registrationOpen, setRegistrationOpen] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [step, setStep] = useState<'dni' | 'form' | 'done'>('dni');
  const [dniInput, setDniInput] = useState(rememberedDni());
  const [lookupMessage, setLookupMessage] = useState<string | null>(null);
  const [looking, setLooking] = useState(false);
  const [form, setForm] = useState<FormState>(EMPTY_FORM);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [confirmation, setConfirmation] = useState<Registration | null>(null);

  useEffect(() => {
    api
      .get<{ competition: PublicCompetition; registrationOpen: boolean }>(`/api/public/competitions/${id}`)
      .then((data) => {
        setCompetition(data.competition);
        setRegistrationOpen(data.registrationOpen);
      })
      .catch((err) => setLoadError(errorMessage(err)));
  }, [id]);

  const preview = useMemo(() => {
    if (!competition || !form.birthDate) return null;
    const age = computeAge(form.birthDate, competition.date, competition.ageCalculationMode);
    const category = findAgeCategory(age, competition.individualAgeCategories);
    return { age, category: category?.name ?? null };
  }, [competition, form.birthDate]);

  async function lookupDni(event: FormEvent) {
    event.preventDefault();
    const dni = dniInput.replace(/[\s.]/g, '');
    if (!/^\d{7,8}$/.test(dni)) {
      setLookupMessage('Ingresá un DNI válido (7 u 8 números).');
      return;
    }
    setLooking(true);
    setLookupMessage(null);
    try {
      const data = await api.get<{ profile: (Omit<FormState, 'time50mFreeTime'> & { time50mFreeMs: number | null }) | null }>(
        `/api/public/swimmers/${dni}`,
      );
      const p = data.profile;
      if (p) {
        setForm({
          dni,
          firstName: p.firstName,
          lastName: p.lastName,
          gender: p.gender,
          birthDate: p.birthDate,
          whatsapp: p.whatsapp ?? '',
          trainingSchedule: p.trainingSchedule ?? '',
          time50mFreeTime: p.time50mFreeMs ? formatSwimTime(p.time50mFreeMs) : '',
          selectedEventIds: [],
        });
        setLookupMessage(`¡Hola ${p.firstName}! Ya nos conocemos. Revisá tus datos y confirmá.`);
      } else {
        setForm({ ...EMPTY_FORM, dni });
        setLookupMessage('Es tu primera vez. Completá tus datos.');
      }
    } catch (err) {
      if (err instanceof HttpError && err.status === 404) {
        setForm({ ...EMPTY_FORM, dni });
        setLookupMessage('Es tu primera vez. Completá tus datos.');
      } else {
        setLookupMessage(errorMessage(err));
        return;
      }
    } finally {
      setLooking(false);
    }
    setStep('form');
  }

  function update<K extends keyof FormState>(key: K, value: FormState[K]) {
    setForm((prev) => ({ ...prev, [key]: value }));
  }

  function toggleEvent(eventId: string) {
    setForm((prev) => ({
      ...prev,
      selectedEventIds: prev.selectedEventIds.includes(eventId)
        ? prev.selectedEventIds.filter((id) => id !== eventId)
        : [...prev.selectedEventIds, eventId],
    }));
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    setSubmitError(null);
    if (!form.gender) {
      setSubmitError('Elegí el sexo para la categoría.');
      return;
    }
    setSubmitting(true);
    try {
      const data = await api.post<{ registration: Registration }>(`/api/public/competitions/${id}/registrations`, {
        ...form,
        gender: form.gender,
      });
      rememberDni(form.dni);
      setConfirmation(data.registration);
      setStep('done');
    } catch (err) {
      setSubmitError(errorMessage(err));
    } finally {
      setSubmitting(false);
    }
  }

  if (loadError) {
    return (
      <Shell>
        <Alert>{loadError}</Alert>
      </Shell>
    );
  }
  if (!competition) {
    return (
      <Shell>
        <Spinner />
      </Shell>
    );
  }

  const individualEvents = competition.events.filter((e) => e.kind === 'INDIVIDUAL');
  const postaEvents = competition.events.filter((e) => e.kind === 'POSTA');

  return (
    <Shell>
      <Card>
        <div className="brand-band mb-4 h-1.5 rounded-full" />
        <p className="text-xs font-semibold uppercase tracking-widest text-brand-700">Competencia de natación</p>
        <h1 className="mt-1 text-2xl font-bold text-navy">{competition.name}</h1>
        <p className="mt-1 text-sm text-slate-600">
          {formatDate(competition.date)} · {competition.location}
        </p>
        <p className="text-sm text-slate-600">{typeLabel(competition.type)}</p>
        {competition.description && <p className="mt-3 text-sm text-slate-700">{competition.description}</p>}
        {competition.posterHtml && (
          <div className="poster-body mt-4 border-t border-slate-200 pt-4 text-sm" dangerouslySetInnerHTML={{ __html: sanitizePosterHtml(competition.posterHtml) }} />
        )}
        {!registrationOpen && <Alert>Las inscripciones para esta competencia están cerradas.</Alert>}
      </Card>

      {registrationOpen && step === 'dni' && (
        <Card title="Inscribirme" className="mt-4">
          <form onSubmit={lookupDni} className="space-y-4">
            <Field label="Tu DNI" hint="Si ya te anotaste en otra competencia, tus datos se completan solos.">
              <Input
                inputMode="numeric"
                autoComplete="off"
                placeholder="Sin puntos"
                value={dniInput}
                onChange={(e) => setDniInput(e.target.value)}
                required
              />
            </Field>
            {lookupMessage && <Alert tone="amber">{lookupMessage}</Alert>}
            <Button type="submit" size="lg" className="w-full" disabled={looking}>
              {looking ? 'Buscando…' : 'Continuar'}
            </Button>
          </form>
        </Card>
      )}

      {registrationOpen && step === 'form' && (
        <Card title="Tus datos" className="mt-4">
          <form onSubmit={submit} className="space-y-4">
            {lookupMessage && <Alert tone="sky">{lookupMessage}</Alert>}
            {submitError && <Alert>{submitError}</Alert>}

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Field label="DNI">
                <Input value={form.dni} disabled />
              </Field>
              <Field label="Sexo">
                <Select value={form.gender} onChange={(e) => update('gender', e.target.value as 'M' | 'F')} required>
                  <option value="">Elegí…</option>
                  <option value="F">Femenino</option>
                  <option value="M">Masculino</option>
                </Select>
              </Field>
              <Field label="Nombre">
                <Input value={form.firstName} onChange={(e) => update('firstName', e.target.value)} required />
              </Field>
              <Field label="Apellido">
                <Input value={form.lastName} onChange={(e) => update('lastName', e.target.value)} required />
              </Field>
              <Field label="Fecha de nacimiento" hint={preview ? `Edad: ${preview.age} años · Categoría: ${preview.category ?? 'fuera de rango'}` : undefined}>
                <Input type="date" value={form.birthDate} onChange={(e) => update('birthDate', e.target.value)} required />
              </Field>
              <Field label="Tiempo en 50 m libre" hint="Ej. 28.45 o 1:05.20">
                <Input value={form.time50mFreeTime} onChange={(e) => update('time50mFreeTime', e.target.value)} placeholder="00.00" />
              </Field>
              <Field label="WhatsApp" hint="Para avisarte sobre equipos y horarios (ej. 11 5555-1234)">
                <Input type="tel" inputMode="tel" autoComplete="tel" value={form.whatsapp} onChange={(e) => update('whatsapp', e.target.value)} placeholder="11 5555-1234" required />
              </Field>
            </div>

            <Field label="Horario de entrenamiento" hint="Escribilo como te quede cómodo: ej. Lunes y miércoles 19 a 20 hs">
              <Textarea rows={2} value={form.trainingSchedule} onChange={(e) => update('trainingSchedule', e.target.value)} />
            </Field>

            {competition.type === 'INDIVIDUAL_Y_POSTAS' && individualEvents.length > 0 && (
              <fieldset className="space-y-2">
                <legend className="text-sm font-medium text-slate-700">Pruebas individuales en las que nadás</legend>
                {individualEvents.map((ev) => (
                  <label key={ev.id} className="flex items-center gap-3 rounded-lg p-2 ring-1 ring-slate-200">
                    <input type="checkbox" checked={form.selectedEventIds.includes(ev.id)} onChange={() => toggleEvent(ev.id)} />
                    {ev.name}
                  </label>
                ))}
              </fieldset>
            )}

            {competition.type === 'INDIVIDUAL_Y_POSTAS' && postaEvents.length > 0 && (
              <fieldset className="space-y-2">
                <legend className="text-sm font-medium text-slate-700">Postas en las que querés participar</legend>
                {postaEvents.map((ev) => (
                  <label key={ev.id} className="flex items-center gap-3 rounded-lg p-2 ring-1 ring-slate-200">
                    <input type="checkbox" checked={form.selectedEventIds.includes(ev.id)} onChange={() => toggleEvent(ev.id)} />
                    {ev.name}
                  </label>
                ))}
                <p className="text-xs text-slate-500">El equipo lo arma el organizador a partir de quienes se anotaron.</p>
              </fieldset>
            )}

            <Button type="submit" size="lg" className="w-full" disabled={submitting}>
              {submitting ? 'Enviando…' : 'Confirmar inscripción'}
            </Button>
            <button type="button" className="w-full text-center text-sm text-slate-500 underline" onClick={() => setStep('dni')}>
              Cambiar DNI
            </button>
          </form>
        </Card>
      )}

      {step === 'done' && confirmation && (
        <Card title="¡Listo, estás inscripto!" className="mt-4">
          <div className="space-y-2 text-sm text-slate-700">
            <p>
              <strong>
                {confirmation.firstName} {confirmation.lastName}
              </strong>{' '}
              · DNI {confirmation.dni}
            </p>
            <p>Edad: {confirmation.computedAge} años · Categoría: {confirmation.individualCategoryName ?? 'a confirmar'}</p>
            <p>Tu inscripción queda guardada: la próxima vez que te anotes, solo tenés que ingresar tu DNI.</p>
          </div>
          <Button variant="secondary" className="mt-4 w-full" onClick={() => setStep('dni')}>
            Inscribir a otra persona
          </Button>
        </Card>
      )}
    </Shell>
  );
}

function Shell({ children }: { children: ReactNode }) {
  return (
    <div className="min-h-screen bg-gradient-to-b from-brand-50 to-slate-50 px-4 py-6">
      <div className="mx-auto max-w-xl">
        <div className="mb-4 flex items-center gap-3">
          <img src="/logo.jpg" alt="Piletas Pacífico" className="h-14 w-14 object-contain" />
          <div>
            <p className="font-bold leading-tight text-navy">Piletas Pacífico</p>
            <p className="text-xs text-brand-700">Muñiz · Inscripciones</p>
          </div>
        </div>
        {children}
      </div>
    </div>
  );
}
