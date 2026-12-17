import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from 'react';
import { Link, useParams } from 'react-router-dom';
import { computeAge, findAgeCategory, formatSwimTime, type Competition, type Registration } from '@competencias/shared';
import { api, errorMessage, HttpError } from '../../api';
import { Alert, Button, Card, Field, Input, Select, Spinner, Textarea } from '../../components/ui';
import { sanitizePosterHtml } from '../../lib/sanitize';
import { formatDate, typeLabel } from '../../format';
import { rememberDni, rememberedDni } from '../../session';

interface PublicCompetition extends Omit<Competition, 'timekeeperCode'> {}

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

interface PublicTeamSummary {
  id: string;
  name: string;
  eventId: string;
  eventName: string;
  members: Array<{ dni: string; firstName: string; lastName: string }>;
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

  const [step, setStep] = useState<'dni' | 'form' | 'done' | 'already_registered' | 'cancelled'>('dni');
  const [dniInput, setDniInput] = useState(rememberedDni());
  const [lookupMessage, setLookupMessage] = useState<string | null>(null);
  const [looking, setLooking] = useState(false);
  const [form, setForm] = useState<FormState>(EMPTY_FORM);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [confirmation, setConfirmation] = useState<Registration | null>(null);
  const [existingReg, setExistingReg] = useState<Registration | null>(null);
  const [existingTeams, setExistingTeams] = useState<PublicTeamSummary[]>([]);
  const [canCancel, setCanCancel] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [cancelError, setCancelError] = useState<string | null>(null);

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
    setCancelError(null);
    try {
      const check = await api.get<
        | { registered: false }
        | { registered: true; registration: Registration; teams: PublicTeamSummary[]; canCancel: boolean }
      >(`/api/public/competitions/${id}/registrations/${dni}`);

      if (check.registered) {
        rememberDni(dni);
        setExistingReg(check.registration);
        setExistingTeams(check.teams);
        setCanCancel(check.canCancel);
        setStep('already_registered');
        return;
      }

      if (!registrationOpen) {
        setLookupMessage('Ese DNI no está inscripto en esta competencia y las inscripciones ya están cerradas.');
        return;
      }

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
      setStep('form');
    } catch (err) {
      if (err instanceof HttpError && err.status === 404) {
        setForm({ ...EMPTY_FORM, dni });
        setLookupMessage('Es tu primera vez. Completá tus datos.');
        setStep('form');
      } else {
        setLookupMessage(errorMessage(err));
      }
    } finally {
      setLooking(false);
    }
  }

  async function cancelRegistration() {
    if (!existingReg) return;
    const teamWarning =
      existingTeams.length > 0
        ? ` Estás asignado a ${existingTeams.map((t) => t.name).join(', ')} y el equipo quedará con un integrante menos.`
        : '';
    if (!window.confirm(`¿Seguro que querés darte de baja de esta competencia?${teamWarning}`)) return;
    setCancelling(true);
    setCancelError(null);
    try {
      await api.del(`/api/public/competitions/${id}/registrations/${existingReg.dni}`);
      setStep('cancelled');
    } catch (err) {
      setCancelError(errorMessage(err));
    } finally {
      setCancelling(false);
    }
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
        <p className="text-sm text-slate-600">{typeLabel(competition.type, competition.external)}</p>
        {competition.description && <p className="mt-3 text-sm text-slate-700">{competition.description}</p>}
        {competition.posterHtml && (
          <div className="poster-body mt-4 border-t border-slate-200 pt-4 text-sm" dangerouslySetInnerHTML={{ __html: sanitizePosterHtml(competition.posterHtml) }} />
        )}
        {!registrationOpen && <Alert>Las inscripciones para esta competencia están cerradas.</Alert>}
      </Card>

      {step === 'dni' && (
        <Card title={registrationOpen ? 'Inscribirme o consultar mi inscripción' : 'Consultar mi inscripción'} className="mt-4">
          <form onSubmit={lookupDni} className="space-y-4">
            <Field
              label="Tu DNI"
              hint={
                registrationOpen
                  ? 'Si ya estás inscripto vas a ver tu estado y equipo. Si es tu primera vez, tus datos se completan solos.'
                  : 'Ingresá tu DNI para ver tu inscripción y equipo asignado.'
              }
            >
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

      {step === 'dni' && <CompetitorInvite />}

      {step === 'already_registered' && existingReg && (
        <Card title="Ya estás inscripto en esta competencia" className="mt-4">
          <div className="space-y-4 text-sm text-slate-700">
            {cancelError && <Alert>{cancelError}</Alert>}
            <div className="rounded-xl bg-emerald-50 p-3.5 text-emerald-900 ring-1 ring-emerald-200">
              <p className="font-semibold">
                {existingReg.firstName} {existingReg.lastName} · DNI {existingReg.dni}
              </p>
              <p className="mt-0.5 text-xs text-emerald-800">
                Edad: {existingReg.computedAge} años · Categoría: {existingReg.individualCategoryName ?? 'a confirmar'} · Pago:{' '}
                <strong>{existingReg.paid ? 'Pagado' : 'Pendiente'}</strong>
              </p>
            </div>

            {existingTeams.length > 0 ? (
              <div className="space-y-2">
                <p className="font-semibold text-slate-900">
                  {existingTeams.length === 1 ? 'Tu equipo asignado' : 'Tus equipos asignados'}
                </p>
                {existingTeams.map((team) => (
                  <div key={team.id} className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                    <p className="font-semibold text-navy">{team.name}</p>
                    <p className="text-xs text-slate-500">{team.eventName}</p>
                    <p className="mt-1.5 text-xs text-slate-700">
                      Integrantes:{' '}
                      {team.members.map((m) => `${m.firstName} ${m.lastName}`).join(' · ')}
                    </p>
                  </div>
                ))}
              </div>
            ) : (
              <p className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-slate-600">
                Todavía no tenés equipo asignado. El organizador te avisará cuando arme los equipos.
              </p>
            )}

            <div className="flex flex-col gap-2 pt-1">
              {canCancel && (
                <Button
                  variant="secondary"
                  className="w-full border-rose-200 text-rose-700 hover:bg-rose-50"
                  disabled={cancelling}
                  onClick={cancelRegistration}
                >
                  {cancelling ? 'Procesando baja…' : 'Darme de baja de esta competencia'}
                </Button>
              )}
              <Button variant="ghost" className="w-full" onClick={() => setStep('dni')}>
                Consultar otro DNI
              </Button>
            </div>
          </div>
        </Card>
      )}

      {step === 'cancelled' && (
        <Card title="Baja confirmada" className="mt-4">
          <div className="space-y-3 text-sm text-slate-700">
            <p>Tu inscripción en esta competencia fue cancelada correctamente.</p>
            <Button variant="secondary" className="w-full" onClick={() => setStep('dni')}>
              Volver al inicio
            </Button>
          </div>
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

      {step === 'done' && confirmation && <CompetitorInvite />}
    </Shell>
  );
}

/** Invitación a crear la cuenta de competidor (seguimiento de tiempos, equipos y competencias en vivo). */
function CompetitorInvite() {
  return (
    <div className="mt-4 rounded-xl bg-white p-4 text-sm text-slate-700 ring-1 ring-brand-200">
      <p className="font-semibold text-navy">¿Querés seguir tu evolución?</p>
      <p className="mt-1">
        Creá tu cuenta de competidor para ver tus mejores tiempos, tus equipos, las próximas competencias y cómo
        venís en vivo el día de la carrera.
      </p>
      <Link to="/competidor/ingresar" className="mt-2 inline-block font-medium text-brand-700 underline">
        Crear mi cuenta o ingresar
      </Link>
    </div>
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
