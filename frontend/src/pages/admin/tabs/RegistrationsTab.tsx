import { useEffect, useMemo, useState, type FormEvent } from 'react';
import type { Competition, Registration } from '@competencias/shared';
import { formatSwimTime, parseSwimTime, computeAge } from '@competencias/shared';
import { api, errorMessage } from '../../../api';
import { Alert, Button, Card, Field, Input, Select, Spinner, Table, Td, Th } from '../../../components/ui';
import { formatDate, genderLabel } from '../../../format';

export function RegistrationsTab({ competition, onChanged }: { competition: Competition; onChanged: () => void }) {
  const [registrations, setRegistrations] = useState<Registration[] | null>(null);
  const [search, setSearch] = useState('');
  const [gender, setGender] = useState('');
  const [category, setCategory] = useState('');
  const [sort, setSort] = useState<'name' | 'time' | 'age'>('name');
  const [payment, setPayment] = useState<'' | 'paid' | 'pending'>('');
  const [togglingDni, setTogglingDni] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<Registration | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function load() {
    try {
      const data = await api.get<{ registrations: Registration[] }>(`/api/competitions/${competition.id}/registrations`);
      setRegistrations(data.registrations);
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [competition.id]);

  const categories = useMemo(
    () => [...new Set((registrations ?? []).map((r) => r.individualCategoryName ?? 'Sin categoría'))].sort(),
    [registrations],
  );

  const paidCount = useMemo(() => (registrations ?? []).filter((r) => r.paid).length, [registrations]);

  const rows = useMemo(() => {
    const term = search.trim().toLowerCase();
    const filtered = (registrations ?? []).filter((r) => {
      if (gender && r.gender !== gender) return false;
      if (category && (r.individualCategoryName ?? 'Sin categoría') !== category) return false;
      if (payment === 'paid' && !r.paid) return false;
      if (payment === 'pending' && r.paid) return false;
      if (!term) return true;
      return `${r.firstName} ${r.lastName} ${r.dni} ${r.trainingSchedule}`.toLowerCase().includes(term);
    });
    return filtered.sort((a, b) => {
      if (sort === 'time') return (a.time50mFreeMs ?? Infinity) - (b.time50mFreeMs ?? Infinity);
      if (sort === 'age') return a.computedAge - b.computedAge;
      return `${a.lastName} ${a.firstName}`.localeCompare(`${b.lastName} ${b.firstName}`);
    });
  }, [registrations, search, gender, category, payment, sort]);

  async function togglePaid(registration: Registration) {
    setTogglingDni(registration.dni);
    setError(null);
    try {
      const data = await api.put<{ registration: Registration }>(
        `/api/competitions/${competition.id}/registrations/${registration.dni}`,
        { paid: !registration.paid },
      );
      setRegistrations((prev) => (prev ?? []).map((r) => (r.dni === registration.dni ? { ...r, paid: data.registration.paid } : r)));
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setTogglingDni(null);
    }
  }

  async function remove(registration: Registration) {
    if (!window.confirm(`¿Dar de baja a ${registration.firstName} ${registration.lastName}?`)) return;
    try {
      await api.del(`/api/competitions/${competition.id}/registrations/${registration.dni}`);
      await load();
      onChanged();
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  function exportCsv() {
    const header = ['DNI', 'Apellido', 'Nombre', 'Sexo', 'Nacimiento', 'Edad', 'Categoría', 'WhatsApp', 'Horario', '50m libre', 'Pruebas'];
    const lines = rows.map((r) =>
      [
        r.dni,
        r.lastName,
        r.firstName,
        genderLabel(r.gender),
        r.birthDate,
        r.computedAge,
        r.individualCategoryName ?? '',
        r.whatsapp ?? '',
        r.trainingSchedule,
        formatSwimTime(r.time50mFreeMs),
        r.selectedEventIds.join(' | '),
      ]
        .map((value) => `"${String(value).replace(/"/g, '""')}"`)
        .join(','),
    );
    const blob = new Blob([[header.join(','), ...lines].join('\n')], { type: 'text/csv;charset=utf-8' });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = `inscriptos-${competition.name.replace(/\s+/g, '-').toLowerCase()}.csv`;
    link.click();
  }

  return (
    <div className="space-y-4">
      {error && <Alert>{error}</Alert>}

      {adding && (
        <AddRegistrationForm
          competition={competition}
          existingDnis={new Set((registrations ?? []).map((r) => r.dni))}
          onCancel={() => setAdding(false)}
          onSaved={async () => {
            setAdding(false);
            await load();
            onChanged();
          }}
        />
      )}

      {editing && (
        <EditRegistrationForm
          competition={competition}
          registration={editing}
          onCancel={() => setEditing(null)}
          onSaved={async () => {
            setEditing(null);
            await load();
            onChanged();
          }}
        />
      )}

      <Card
        title={`Inscriptos (${registrations?.length ?? 0}) · Pagaron ${paidCount}`}
        actions={
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              onClick={() => {
                setEditing(null);
                setAdding(true);
              }}
            >
              + Agregar nadador
            </Button>
            <Button variant="secondary" size="sm" onClick={exportCsv} disabled={!registrations?.length}>
              Exportar CSV
            </Button>
          </div>
        }
      >
        <div className="mb-4 grid gap-3 md:grid-cols-5">
          <Input placeholder="Buscar por nombre, DNI u horario" value={search} onChange={(e) => setSearch(e.target.value)} />
          <Select value={gender} onChange={(e) => setGender(e.target.value)}>
            <option value="">Todos los sexos</option>
            <option value="F">Femenino</option>
            <option value="M">Masculino</option>
          </Select>
          <Select value={payment} onChange={(e) => setPayment(e.target.value as typeof payment)}>
            <option value="">Todos los pagos</option>
            <option value="paid">Pagó</option>
            <option value="pending">Pendiente</option>
          </Select>
          <Select value={category} onChange={(e) => setCategory(e.target.value)}>
            <option value="">Todas las categorías</option>
            {categories.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </Select>
          <Select value={sort} onChange={(e) => setSort(e.target.value as typeof sort)}>
            <option value="name">Ordenar por apellido</option>
            <option value="time">Ordenar por 50m libre</option>
            <option value="age">Ordenar por edad</option>
          </Select>
        </div>

        {!registrations ? (
          <Spinner />
        ) : rows.length === 0 ? (
          <p className="py-8 text-center text-sm text-slate-500">Todavía no hay inscriptos con esos filtros.</p>
        ) : (
          <>
            <div className="space-y-3 md:hidden">
              {rows.map((r) => (
                <div key={r.dni} className="rounded-xl border border-slate-200 p-3.5">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className="font-semibold text-slate-900">
                        {r.lastName}, {r.firstName}
                      </p>
                      <p className="text-xs text-slate-500">
                        DNI {r.dni} · {genderLabel(r.gender)} · {r.computedAge} años · {r.individualCategoryName ?? 'Fuera de rango'}
                      </p>
                    </div>
                    <span className="font-mono text-xs font-semibold text-slate-700">50m: {formatSwimTime(r.time50mFreeMs)}</span>
                  </div>
                  {r.trainingSchedule && <p className="mt-1.5 text-xs text-slate-600">{r.trainingSchedule}</p>}
                  <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-2.5">
                    {r.whatsapp ? (
                      <a
                        href={whatsappUrl(r.whatsapp)}
                        target="_blank"
                        rel="noreferrer"
                        className="font-mono text-xs font-medium text-emerald-700 hover:underline"
                      >
                        WhatsApp: {r.whatsapp}
                      </a>
                    ) : (
                      <span className="text-xs text-slate-400">Sin WhatsApp</span>
                    )}
                    <div className="flex flex-wrap items-center gap-1.5">
                      <PaymentToggle registration={r} busy={togglingDni === r.dni} onToggle={() => togglePaid(r)} />
                      <Button variant="secondary" size="sm" onClick={() => setEditing(r)}>
                        Editar
                      </Button>
                      <Button variant="ghost" size="sm" className="text-rose-700" onClick={() => remove(r)}>
                        Baja
                      </Button>
                    </div>
                  </div>
                </div>
              ))}
            </div>

            <div className="hidden md:block">
              <Table>
                <thead className="bg-slate-50">
                  <tr>
                    <Th>Nadador</Th>
                    <Th>DNI</Th>
                    <Th>Sexo</Th>
                    <Th>Edad</Th>
                    <Th>Categoría</Th>
                    <Th>WhatsApp</Th>
                    <Th>Horario de entrenamiento</Th>
                    <Th>50m libre</Th>
                    <Th>Pago</Th>
                    {competition.type === 'INDIVIDUAL_Y_POSTAS' && <Th>Pruebas</Th>}
                    <Th className="text-right">Acciones</Th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {rows.map((r) => (
                    <tr key={r.dni} className="hover:bg-slate-50">
                      <Td className="font-medium">
                        {r.lastName}, {r.firstName}
                      </Td>
                      <Td className="font-mono text-xs">{r.dni}</Td>
                      <Td>{genderLabel(r.gender)}</Td>
                      <Td>{r.computedAge}</Td>
                      <Td>{r.individualCategoryName ?? <span className="text-slate-400">Fuera de rango</span>}</Td>
                      <Td>
                        {r.whatsapp ? (
                          <a
                            href={whatsappUrl(r.whatsapp)}
                            target="_blank"
                            rel="noreferrer"
                            className="font-mono text-xs text-emerald-700 hover:underline"
                          >
                            {r.whatsapp}
                          </a>
                        ) : (
                          '—'
                        )}
                      </Td>
                      <Td className="max-w-xs truncate">{r.trainingSchedule || '—'}</Td>
                      <Td className="font-mono">{formatSwimTime(r.time50mFreeMs)}</Td>
                      <Td>
                        <PaymentToggle registration={r} busy={togglingDni === r.dni} onToggle={() => togglePaid(r)} />
                      </Td>
                      {competition.type === 'INDIVIDUAL_Y_POSTAS' && (
                        <Td>
                          {r.selectedEventIds
                            .map((eid) => competition.events.find((e) => e.id === eid)?.name ?? eid)
                            .join(', ') || '—'}
                        </Td>
                      )}
                      <Td className="text-right">
                        <Button variant="ghost" size="sm" onClick={() => setEditing(r)}>
                          Editar
                        </Button>
                        <Button variant="ghost" size="sm" className="text-rose-700" onClick={() => remove(r)}>
                          Dar de baja
                        </Button>
                      </Td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            </div>
          </>
        )}
      </Card>
    </div>
  );
}

interface GlobalSwimmer {
  dni: string;
  firstName: string;
  lastName: string;
  gender: 'M' | 'F';
  birthDate: string;
  whatsapp: string;
  trainingSchedule: string;
  time50mFreeMs: number | null;
}

function AddRegistrationForm({
  competition,
  existingDnis,
  onCancel,
  onSaved,
}: {
  competition: Competition;
  existingDnis: Set<string>;
  onCancel: () => void;
  onSaved: () => void;
}) {
  const [swimmers, setSwimmers] = useState<GlobalSwimmer[]>([]);
  const [pickerSearch, setPickerSearch] = useState('');
  const [form, setForm] = useState({
    dni: '',
    firstName: '',
    lastName: '',
    gender: 'F' as 'M' | 'F',
    birthDate: '',
    whatsapp: '',
    trainingSchedule: '',
    time50mFreeTime: '',
    selectedEventIds: [] as string[],
    paid: false,
  });
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    api
      .get<{ swimmers: GlobalSwimmer[] }>('/api/swimmers')
      .then((d) => setSwimmers(d.swimmers))
      .catch(() => {});
  }, []);

  const suggestions = useMemo(() => {
    const available = swimmers.filter((s) => !existingDnis.has(s.dni));
    const term = pickerSearch.trim().toLowerCase();
    if (!term) return available.slice(0, 8);
    return available
      .filter((s) => `${s.lastName} ${s.firstName} ${s.dni}`.toLowerCase().includes(term))
      .slice(0, 8);
  }, [swimmers, existingDnis, pickerSearch]);

  function pickSwimmer(s: GlobalSwimmer) {
    const time = formatSwimTime(s.time50mFreeMs);
    setForm((prev) => ({
      ...prev,
      dni: s.dni,
      firstName: s.firstName,
      lastName: s.lastName,
      gender: s.gender,
      birthDate: s.birthDate,
      whatsapp: s.whatsapp ?? '',
      trainingSchedule: s.trainingSchedule ?? '',
      time50mFreeTime: time === '—' ? '' : time,
    }));
    setPickerSearch('');
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    if (form.time50mFreeTime && parseSwimTime(form.time50mFreeTime) === null) {
      setError('Tiempo inválido (ej. 28.45 o 1:05.20)');
      return;
    }
    setSaving(true);
    try {
      await api.post(`/api/competitions/${competition.id}/registrations`, form);
      onSaved();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  const previewAge = form.birthDate ? computeAge(form.birthDate, competition.date, competition.ageCalculationMode) : null;

  return (
    <Card title="Agregar nadador a la competencia">
      <form onSubmit={submit} className="space-y-4">
        {error && <Alert>{error}</Alert>}

        {swimmers.length > 0 && (
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
            <label className="block text-xs font-medium text-slate-600">
              Elegir del padrón de nadadores (opcional, o completá los datos abajo)
            </label>
            <Input
              className="mt-1.5 bg-white"
              placeholder="Buscar por apellido, nombre o DNI…"
              value={pickerSearch}
              onChange={(e) => setPickerSearch(e.target.value)}
            />
            {suggestions.length > 0 && (
              <div className="mt-2 flex flex-wrap gap-1.5">
                {suggestions.map((s) => (
                  <button
                    key={s.dni}
                    type="button"
                    onClick={() => pickSwimmer(s)}
                    className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:border-brand-400 hover:bg-brand-50"
                  >
                    {s.lastName}, {s.firstName} <span className="font-mono text-slate-400">({s.dni})</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        <div className="grid gap-4 md:grid-cols-4">
          <Field label="DNI">
            <Input
              inputMode="numeric"
              value={form.dni}
              onChange={(e) => setForm({ ...form, dni: e.target.value.replace(/\D/g, '') })}
              placeholder="Sin puntos"
              required
            />
          </Field>
          <Field label="Nombre">
            <Input value={form.firstName} onChange={(e) => setForm({ ...form, firstName: e.target.value })} required />
          </Field>
          <Field label="Apellido">
            <Input value={form.lastName} onChange={(e) => setForm({ ...form, lastName: e.target.value })} required />
          </Field>
          <Field label="Sexo">
            <Select value={form.gender} onChange={(e) => setForm({ ...form, gender: e.target.value as 'M' | 'F' })}>
              <option value="F">Femenino</option>
              <option value="M">Masculino</option>
            </Select>
          </Field>
          <Field label="Fecha de nacimiento" hint={previewAge !== null ? `Edad: ${previewAge} años` : undefined}>
            <Input type="date" value={form.birthDate} onChange={(e) => setForm({ ...form, birthDate: e.target.value })} required />
          </Field>
          <Field label="WhatsApp">
            <Input type="tel" value={form.whatsapp} onChange={(e) => setForm({ ...form, whatsapp: e.target.value })} placeholder="11 5555-1234" />
          </Field>
          <Field label="Horario de entrenamiento">
            <Input value={form.trainingSchedule} onChange={(e) => setForm({ ...form, trainingSchedule: e.target.value })} />
          </Field>
          <Field label="Tiempo 50m libre" hint="Ej. 28.45 o 1:05.20">
            <Input value={form.time50mFreeTime} onChange={(e) => setForm({ ...form, time50mFreeTime: e.target.value })} />
          </Field>
          <div className="flex items-end md:col-span-4">
            <label className="flex items-center gap-2 text-sm font-medium text-slate-700">
              <input
                type="checkbox"
                checked={form.paid}
                onChange={(e) => setForm({ ...form, paid: e.target.checked })}
                className="h-4 w-4 rounded border-slate-300"
              />
              Pagó la inscripción
            </label>
          </div>
          {competition.type === 'INDIVIDUAL_Y_POSTAS' && (
            <div className="md:col-span-4">
              <span className="text-sm font-medium text-slate-700">Pruebas</span>
              <div className="mt-1 flex flex-wrap gap-3">
                {competition.events.map((ev) => (
                  <label key={ev.id} className="flex items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      checked={form.selectedEventIds.includes(ev.id)}
                      onChange={(e) =>
                        setForm({
                          ...form,
                          selectedEventIds: e.target.checked
                            ? [...form.selectedEventIds, ev.id]
                            : form.selectedEventIds.filter((id) => id !== ev.id),
                        })
                      }
                    />
                    {ev.name}
                  </label>
                ))}
              </div>
            </div>
          )}
        </div>
        <div className="flex justify-end gap-2">
          <Button variant="secondary" type="button" onClick={onCancel}>
            Cancelar
          </Button>
          <Button type="submit" disabled={saving}>
            {saving ? 'Agregando…' : 'Agregar a la competencia'}
          </Button>
        </div>
      </form>
    </Card>
  );
}

function EditRegistrationForm({
  competition,
  registration,
  onCancel,
  onSaved,
}: {
  competition: Competition;
  registration: Registration;
  onCancel: () => void;
  onSaved: () => void;
}) {
  const [form, setForm] = useState({
    firstName: registration.firstName,
    lastName: registration.lastName,
    gender: registration.gender,
    birthDate: registration.birthDate,
    whatsapp: registration.whatsapp ?? '',
    trainingSchedule: registration.trainingSchedule,
    time50mFreeTime: formatSwimTime(registration.time50mFreeMs) === '—' ? '' : formatSwimTime(registration.time50mFreeMs),
    selectedEventIds: registration.selectedEventIds,
    paid: registration.paid ?? false,
  });
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const individualEvents = competition.events;

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    if (form.time50mFreeTime && parseSwimTime(form.time50mFreeTime) === null) {
      setError('Tiempo inválido (ej. 28.45 o 1:05.20)');
      return;
    }
    setSaving(true);
    try {
      await api.put(`/api/competitions/${competition.id}/registrations/${registration.dni}`, form);
      onSaved();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  const previewAge = form.birthDate ? computeAge(form.birthDate, competition.date, competition.ageCalculationMode) : null;

  return (
    <Card title={`Editar a ${registration.firstName} ${registration.lastName} · DNI ${registration.dni}`}>
      <form onSubmit={submit} className="space-y-4">
        {error && <Alert>{error}</Alert>}
        <div className="grid gap-4 md:grid-cols-4">
          <Field label="Nombre">
            <Input value={form.firstName} onChange={(e) => setForm({ ...form, firstName: e.target.value })} required />
          </Field>
          <Field label="Apellido">
            <Input value={form.lastName} onChange={(e) => setForm({ ...form, lastName: e.target.value })} required />
          </Field>
          <Field label="Sexo">
            <Select value={form.gender} onChange={(e) => setForm({ ...form, gender: e.target.value as 'M' | 'F' })}>
              <option value="F">Femenino</option>
              <option value="M">Masculino</option>
            </Select>
          </Field>
          <Field label="Fecha de nacimiento" hint={previewAge !== null ? `Edad: ${previewAge} años` : undefined}>
            <Input type="date" value={form.birthDate} onChange={(e) => setForm({ ...form, birthDate: e.target.value })} required />
          </Field>
          <Field label="WhatsApp">
            <Input type="tel" value={form.whatsapp} onChange={(e) => setForm({ ...form, whatsapp: e.target.value })} placeholder="11 5555-1234" />
          </Field>
          <Field label="Horario de entrenamiento">
            <Input value={form.trainingSchedule} onChange={(e) => setForm({ ...form, trainingSchedule: e.target.value })} />
          </Field>
          <Field label="Tiempo 50m libre" hint="Ej. 28.45 o 1:05.20">
            <Input value={form.time50mFreeTime} onChange={(e) => setForm({ ...form, time50mFreeTime: e.target.value })} />
          </Field>
          <div className="flex items-end md:col-span-4">
            <label className="flex items-center gap-2 text-sm font-medium text-slate-700">
              <input
                type="checkbox"
                checked={form.paid}
                onChange={(e) => setForm({ ...form, paid: e.target.checked })}
                className="h-4 w-4 rounded border-slate-300"
              />
              Pagó la inscripción
            </label>
          </div>
          {competition.type === 'INDIVIDUAL_Y_POSTAS' && (
            <div className="md:col-span-2">
              <span className="text-sm font-medium text-slate-700">Pruebas</span>
              <div className="mt-1 flex flex-wrap gap-3">
                {individualEvents.map((ev) => (
                  <label key={ev.id} className="flex items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      checked={form.selectedEventIds.includes(ev.id)}
                      onChange={(e) =>
                        setForm({
                          ...form,
                          selectedEventIds: e.target.checked
                            ? [...form.selectedEventIds, ev.id]
                            : form.selectedEventIds.filter((id) => id !== ev.id),
                        })
                      }
                    />
                    {ev.name}
                  </label>
                ))}
              </div>
            </div>
          )}
        </div>
        <p className="text-xs text-slate-500">
          Al guardar se recalculan la edad, la categoría y los equipos donde participa el nadador.
          Inscripto desde {formatDate(registration.registeredAt.slice(0, 10))}.
        </p>
        <div className="flex justify-end gap-2">
          <Button variant="secondary" type="button" onClick={onCancel}>
            Cancelar
          </Button>
          <Button type="submit" disabled={saving}>
            {saving ? 'Guardando…' : 'Guardar cambios'}
          </Button>
        </div>
      </form>
    </Card>
  );
}

/** Badge clicable que alterna el estado de pago en un clic. */
function PaymentToggle({
  registration,
  busy,
  onToggle,
}: {
  registration: Registration;
  busy: boolean;
  onToggle: () => void;
}) {
  const paid = registration.paid === true;
  return (
    <button
      type="button"
      onClick={onToggle}
      disabled={busy}
      title={paid ? 'Marcar como pendiente de pago' : 'Marcar como pagado'}
      className={`inline-flex items-center rounded-full px-2.5 py-1 text-xs font-semibold transition disabled:opacity-60 ${
        paid
          ? 'bg-emerald-100 text-emerald-800 hover:bg-emerald-200'
          : 'bg-amber-100 text-amber-800 hover:bg-amber-200'
      }`}
    >
      {busy ? 'Guardando…' : paid ? 'Pagó' : 'Pendiente'}
    </button>
  );
}

/** Construye el enlace wa.me limpiando símbolos; si son 10 dígitos (celular AR) antepone 549. */
function whatsappUrl(raw: string): string {
  const digits = raw.replace(/\D/g, '');
  const normalized = digits.length === 10 ? `549${digits}` : digits;
  return `https://wa.me/${normalized}`;
}
