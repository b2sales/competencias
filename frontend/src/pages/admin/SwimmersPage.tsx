import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { computeAge, formatSwimTime, parseSwimTime } from '@competencias/shared';
import { api, errorMessage } from '../../api';
import { Alert, Button, Card, Field, Input, PageTitle, Select, Spinner, Table, Td, Th } from '../../components/ui';
import { formatDate, genderLabel } from '../../format';

/** Nadador del padrón global (un registro por DNI). */
interface Swimmer {
  dni: string;
  firstName: string;
  lastName: string;
  gender: 'M' | 'F';
  birthDate: string;
  whatsapp: string;
  trainingSchedule: string;
  time50mFreeMs: number | null;
  updatedAt: string | null;
}

type FormValues = {
  dni: string;
  firstName: string;
  lastName: string;
  gender: 'M' | 'F';
  birthDate: string;
  whatsapp: string;
  trainingSchedule: string;
  time50mFreeTime: string;
};

const EMPTY_FORM: FormValues = {
  dni: '',
  firstName: '',
  lastName: '',
  gender: 'M',
  birthDate: '',
  whatsapp: '',
  trainingSchedule: '',
  time50mFreeTime: '',
};

/** Enlace wa.me: quita símbolos y, si son 10 dígitos (celular AR), antepone 549. */
function whatsappUrl(raw: string): string {
  const digits = raw.replace(/\D/g, '');
  const normalized = digits.length === 10 ? `549${digits}` : digits;
  return `https://wa.me/${normalized}`;
}

const AGE_RANGES = [
  { value: '0-20', label: 'Hasta 20 años', min: 0, max: 20 },
  { value: '21-25', label: '21 a 25 años', min: 21, max: 25 },
  { value: '26-30', label: '26 a 30 años', min: 26, max: 30 },
  { value: '31-35', label: '31 a 35 años', min: 31, max: 35 },
  { value: '36-40', label: '36 a 40 años', min: 36, max: 40 },
  { value: '41-45', label: '41 a 45 años', min: 41, max: 45 },
  { value: '46-50', label: '46 a 50 años', min: 46, max: 50 },
  { value: '51-60', label: '51 a 60 años', min: 51, max: 60 },
  { value: '61-200', label: 'Más de 60 años', min: 61, max: 200 },
] as const;

export function SwimmersPage() {
  const [swimmers, setSwimmers] = useState<Swimmer[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [gender, setGender] = useState('');
  const [ageRange, setAgeRange] = useState('');
  const [sort, setSort] = useState<'name' | 'time' | 'birth'>('name');
  const [editing, setEditing] = useState<Swimmer | 'new' | null>(null);

  async function load() {
    try {
      const data = await api.get<{ swimmers: Swimmer[] }>('/api/swimmers');
      setSwimmers(data.swimmers);
      setError(null);
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  useEffect(() => {
    void load();
  }, []);

  const rows = useMemo(() => {
    const term = search.trim().toLowerCase();
    const today = new Date().toISOString().slice(0, 10);
    const selectedRange = AGE_RANGES.find((r) => r.value === ageRange) ?? null;
    const filtered = (swimmers ?? []).filter((s) => {
      if (gender && s.gender !== gender) return false;
      if (selectedRange) {
        if (!s.birthDate) return false;
        const age = computeAge(s.birthDate, today, 'EXACT_DATE');
        if (age < selectedRange.min || age > selectedRange.max) return false;
      }
      if (!term) return true;
      return `${s.firstName} ${s.lastName} ${s.dni} ${s.whatsapp} ${s.trainingSchedule}`.toLowerCase().includes(term);
    });
    return filtered.sort((a, b) => {
      if (sort === 'time') return (a.time50mFreeMs ?? Infinity) - (b.time50mFreeMs ?? Infinity);
      if (sort === 'birth') return a.birthDate.localeCompare(b.birthDate);
      return `${a.lastName} ${a.firstName}`.localeCompare(`${b.lastName} ${b.firstName}`, 'es');
    });
  }, [swimmers, search, gender, ageRange, sort]);

  function exportCsv() {
    const header = ['DNI', 'Apellido', 'Nombre', 'Sexo', 'Nacimiento', 'WhatsApp', 'Horario', '50m libre'];
    const lines = rows.map((s) =>
      [s.dni, s.lastName, s.firstName, genderLabel(s.gender), s.birthDate, s.whatsapp, s.trainingSchedule, formatSwimTime(s.time50mFreeMs)]
        .map((value) => `"${String(value ?? '').replace(/"/g, '""')}"`)
        .join(','),
    );
    const blob = new Blob([[header.join(','), ...lines].join('\n')], { type: 'text/csv;charset=utf-8' });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = 'nadadores.csv';
    link.click();
  }

  return (
    <>
      <PageTitle
        title="Nadadores"
        subtitle="Padrón común a todas las competencias. Se actualiza solo con cada inscripción y también desde acá."
        actions={
          <div className="flex gap-2">
            <Button variant="secondary" size="sm" onClick={exportCsv} disabled={!rows.length}>
              Exportar CSV
            </Button>
            <Button size="sm" onClick={() => setEditing('new')}>
              Nuevo nadador
            </Button>
          </div>
        }
      />

      {error && <Alert>{error}</Alert>}
      {message && <Alert tone="green">{message}</Alert>}

      {editing && (
        <SwimmerForm
          initial={editing === 'new' ? null : editing}
          onCancel={() => setEditing(null)}
          onSaved={async (saved) => {
            setEditing(null);
            setMessage(`Datos guardados: ${saved.firstName} ${saved.lastName}`);
            await load();
          }}
        />
      )}

      <Card title={`Nadadores (${swimmers?.length ?? 0})`}>
        <div className="mb-4 grid gap-3 md:grid-cols-4">
          <Input placeholder="Buscar por nombre, DNI, WhatsApp u horario" value={search} onChange={(e) => setSearch(e.target.value)} />
          <Select value={gender} onChange={(e) => setGender(e.target.value)}>
            <option value="">Todos los sexos</option>
            <option value="F">Femenino</option>
            <option value="M">Masculino</option>
          </Select>
          <Select value={ageRange} onChange={(e) => setAgeRange(e.target.value)}>
            <option value="">Todas las edades</option>
            {AGE_RANGES.map((r) => (
              <option key={r.value} value={r.value}>
                {r.label}
              </option>
            ))}
          </Select>
          <Select value={sort} onChange={(e) => setSort(e.target.value as typeof sort)}>
            <option value="name">Ordenar por apellido</option>
            <option value="time">Ordenar por 50m libre</option>
            <option value="birth">Ordenar por nacimiento</option>
          </Select>
        </div>

        {!swimmers ? (
          <Spinner />
        ) : rows.length === 0 ? (
          <p className="py-8 text-center text-sm text-slate-500">
            {swimmers.length === 0 ? 'Todavía no hay nadadores en el padrón.' : 'Ningún nadador coincide con los filtros.'}
          </p>
        ) : (
          <>
            <div className="space-y-3 md:hidden">
              {rows.map((s) => (
                <div key={s.dni} className="rounded-xl border border-slate-200 p-3.5">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className="font-semibold text-slate-900">
                        {s.lastName}, {s.firstName}
                      </p>
                      <p className="text-xs text-slate-500">
                        DNI {s.dni} · {genderLabel(s.gender)} ·{' '}
                        {s.birthDate ? `${computeAge(s.birthDate, new Date().toISOString().slice(0, 10), 'EXACT_DATE')} años` : '—'}
                      </p>
                    </div>
                    <span className="font-mono text-xs font-semibold text-slate-700">50m: {formatSwimTime(s.time50mFreeMs)}</span>
                  </div>
                  {s.trainingSchedule && <p className="mt-1.5 text-xs text-slate-600">{s.trainingSchedule}</p>}
                  <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-2.5">
                    {s.whatsapp ? (
                      <a
                        href={whatsappUrl(s.whatsapp)}
                        target="_blank"
                        rel="noreferrer"
                        className="font-mono text-xs font-medium text-emerald-700 hover:underline"
                      >
                        WhatsApp: {s.whatsapp}
                      </a>
                    ) : (
                      <span className="text-xs text-slate-400">Sin WhatsApp</span>
                    )}
                    <Button variant="secondary" size="sm" onClick={() => setEditing(s)}>
                      Editar
                    </Button>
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
                    <Th>WhatsApp</Th>
                    <Th>Horario de entrenamiento</Th>
                    <Th>50m libre</Th>
                    <Th className="text-right">Acciones</Th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {rows.map((s) => (
                    <tr key={s.dni} className="hover:bg-slate-50">
                      <Td className="font-medium">
                        {s.lastName}, {s.firstName}
                      </Td>
                      <Td className="font-mono text-xs">{s.dni}</Td>
                      <Td>{genderLabel(s.gender)}</Td>
                      <Td>{s.birthDate ? computeAge(s.birthDate, new Date().toISOString().slice(0, 10), 'EXACT_DATE') : '—'}</Td>
                      <Td>
                        {s.whatsapp ? (
                          <a href={whatsappUrl(s.whatsapp)} target="_blank" rel="noreferrer" className="font-mono text-xs text-emerald-700 hover:underline">
                            {s.whatsapp}
                          </a>
                        ) : (
                          '—'
                        )}
                      </Td>
                      <Td className="max-w-xs truncate">{s.trainingSchedule || '—'}</Td>
                      <Td className="font-mono">{formatSwimTime(s.time50mFreeMs)}</Td>
                      <Td className="text-right">
                        <Button variant="ghost" size="sm" onClick={() => setEditing(s)}>
                          Editar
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
    </>
  );
}

function SwimmerForm({
  initial,
  onCancel,
  onSaved,
}: {
  initial: Swimmer | null;
  onCancel: () => void;
  onSaved: (saved: Swimmer) => void | Promise<void>;
}) {
  const [form, setForm] = useState<FormValues>(
    initial
      ? {
          dni: initial.dni,
          firstName: initial.firstName,
          lastName: initial.lastName,
          gender: initial.gender,
          birthDate: initial.birthDate,
          whatsapp: initial.whatsapp,
          trainingSchedule: initial.trainingSchedule,
          time50mFreeTime: initial.time50mFreeMs ? formatSwimTime(initial.time50mFreeMs) : '',
        }
      : EMPTY_FORM,
  );
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    if (form.time50mFreeTime && parseSwimTime(form.time50mFreeTime) === null) {
      setError('Tiempo inválido (ej. 28.45 o 1:05.20)');
      return;
    }
    setSaving(true);
    try {
      const payload = { ...form, dni: form.dni.replace(/[\s.]/g, '') };
      const data = initial
        ? await api.put<{ swimmer: Swimmer }>(`/api/swimmers/${initial.dni}`, payload)
        : await api.post<{ swimmer: Swimmer }>('/api/swimmers', payload);
      await onSaved(data.swimmer);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  const previewAge = form.birthDate ? computeAge(form.birthDate, new Date().toISOString().slice(0, 10), 'EXACT_DATE') : null;

  return (
    <Card title={initial ? `Editar a ${initial.firstName} ${initial.lastName}` : 'Nuevo nadador'} className="mb-6">
      <form onSubmit={submit} className="space-y-4">
        {error && <Alert>{error}</Alert>}
        <div className="grid gap-4 md:grid-cols-4">
          <Field label="DNI">
            <Input
              value={form.dni}
              disabled={Boolean(initial)}
              onChange={(e) => setForm({ ...form, dni: e.target.value })}
              inputMode="numeric"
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
        </div>
        {initial && (
          <p className="text-xs text-slate-500">
            Último cambio: {initial.updatedAt ? formatDate(initial.updatedAt.slice(0, 10)) : 'sin registro'}. El DNI no se puede modificar.
          </p>
        )}
        <div className="flex justify-end gap-2">
          <Button variant="secondary" type="button" onClick={onCancel}>
            Cancelar
          </Button>
          <Button type="submit" disabled={saving}>
            {saving ? 'Guardando…' : 'Guardar'}
          </Button>
        </div>
      </form>
    </Card>
  );
}
