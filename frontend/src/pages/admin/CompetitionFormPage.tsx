import { useEffect, useState, type FormEvent } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { formatTeamAgeRange, type AgeCategory, type Competition, type CompetitionEvent, type TeamAgeCategory } from '@competencias/shared';
import { api, errorMessage } from '../../api';
import { Alert, Button, Card, Field, Input, PageTitle, Select, Spinner, Textarea } from '../../components/ui';
import {
  PRESET_INDIVIDUAL_AGE_CATEGORIES,
  PRESET_TEAM_AGE_CATEGORIES,
  QUICK_EVENTS,
  TEAM_SIZE_OPTIONS,
} from '../../presets';

type Draft = Omit<Competition, 'id' | 'createdAt' | 'updatedAt'>;

const EMPTY_DRAFT: Draft = {
  name: '',
  type: 'POSTA_AMERICANA',
  status: 'OPEN',
  date: '',
  registrationDeadline: '',
  location: 'Piletas Pacífico (Muñiz)',
  description: '',
  posterHtml: '',
  ageCalculationMode: 'COMPETITION_YEAR',
  individualSplitByGender: true,
  individualAgeCategories: PRESET_INDIVIDUAL_AGE_CATEGORIES,
  teamGenderMode: 'NONE',
  teamSize: 5,
  teamAgeCategories: PRESET_TEAM_AGE_CATEGORIES,
  postaDurationMinutes: 30,
  postaDefaultLegMeters: 50,
  events: [],
};

export function CompetitionFormPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const isEdit = Boolean(id);
  const [draft, setDraft] = useState<Draft | null>(isEdit ? null : EMPTY_DRAFT);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!id) return;
    api
      .get<{ competition: Competition }>(`/api/competitions/${id}`)
      .then(({ competition }) => {
        const { id: _id, createdAt: _c, updatedAt: _u, ...rest } = competition;
        setDraft(rest);
      })
      .catch((err) => setError(errorMessage(err)));
  }, [id]);

  if (!draft) return error ? <Alert>{error}</Alert> : <Spinner />;

  const set = <K extends keyof Draft>(key: K, value: Draft[K]) => setDraft((prev) => (prev ? { ...prev, [key]: value } : prev));

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setSaving(true);
    try {
      if (isEdit) {
        await api.put(`/api/competitions/${id}`, draft);
        navigate(`/admin/competencias/${id}`);
      } else {
        const created = await api.post<{ competition: Competition }>('/api/competitions', draft);
        navigate(`/admin/competencias/${created.competition.id}`);
      }
    } catch (err) {
      setError(errorMessage(err));
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-6">
      <PageTitle
        title={isEdit ? 'Editar competencia' : 'Nueva competencia'}
        subtitle="Las categorías y pruebas se pueden cambiar después; los inscriptos y equipos se recalculan automáticamente."
        actions={
          <div className="flex gap-2">
            <Button variant="secondary" type="button" onClick={() => navigate(-1)}>
              Cancelar
            </Button>
            <Button type="submit" disabled={saving}>
              {saving ? 'Guardando…' : 'Guardar competencia'}
            </Button>
          </div>
        }
      />

      {error && <Alert>{error}</Alert>}

      <Card title="Datos generales">
        <div className="grid gap-4 md:grid-cols-2">
          <Field label="Nombre">
            <Input required value={draft.name} onChange={(e) => set('name', e.target.value)} placeholder="Copa de invierno 2026" />
          </Field>
          <Field label="Estado">
            <Select value={draft.status} onChange={(e) => set('status', e.target.value as Draft['status'])}>
              <option value="OPEN">Inscripción abierta</option>
              <option value="CLOSED">Inscripción cerrada</option>
              <option value="FINISHED">Finalizada</option>
            </Select>
          </Field>
          <Field label="Fecha de la competencia">
            <Input type="date" required value={draft.date} onChange={(e) => set('date', e.target.value)} />
          </Field>
          <Field label="Último día para inscribirse">
            <Input type="date" required value={draft.registrationDeadline} onChange={(e) => set('registrationDeadline', e.target.value)} />
          </Field>
          <Field label="Sede">
            <Input value={draft.location} onChange={(e) => set('location', e.target.value)} />
          </Field>
          <Field label="Cálculo de edad" hint="Año de la competencia (habitual en máster) o edad cumplida a la fecha.">
            <Select value={draft.ageCalculationMode} onChange={(e) => set('ageCalculationMode', e.target.value as Draft['ageCalculationMode'])}>
              <option value="COMPETITION_YEAR">Año calendario de la competencia</option>
              <option value="EXACT_DATE">Edad cumplida a la fecha de la competencia</option>
            </Select>
          </Field>
          <Field label="Descripción breve (se muestra en el QR)" hint="Para el afiche con formato, usá el editor de la pestaña Afiche.">
            <Textarea rows={3} value={draft.description} onChange={(e) => set('description', e.target.value)} />
          </Field>
        </div>
      </Card>

      <Card title="Modalidad">
        <label className="mb-4 flex cursor-pointer items-start gap-3 rounded-xl bg-amber-50 p-4 ring-1 ring-amber-200">
          <input
            type="checkbox"
            className="mt-1"
            checked={Boolean(draft.external)}
            disabled={isEdit && draft.type !== 'POSTA_AMERICANA'}
            onChange={(e) => setDraft((prev) => (prev ? { ...prev, external: e.target.checked, type: e.target.checked ? 'POSTA_AMERICANA' : prev.type } : prev))}
          />
          <span>
            <span className="font-semibold">Competencia externa (pileta de terceros)</span>
            <span className="mt-1 block text-xs text-slate-600">
              Se arma igual que una posta americana (inscripción con QR, categorías, equipos), pero sin series ni carriles ni
              largada central. Los cronometristas entran con un link, eligen uno o más equipos y largan a mano.
            </span>
          </span>
        </label>
        <div className={`mb-4 grid gap-3 md:grid-cols-2 ${draft.external ? 'hidden' : ''}`}>
          <label className={`cursor-pointer rounded-xl p-4 ring-1 ${draft.type === 'POSTA_AMERICANA' ? 'bg-brand-50 ring-brand-400' : 'ring-slate-200'}`}>
            <input type="radio" className="mr-2" checked={draft.type === 'POSTA_AMERICANA'} onChange={() => set('type', 'POSTA_AMERICANA')} />
            <span className="font-semibold">Posta americana</span>
            <p className="mt-1 text-xs text-slate-500">Equipos de 5 (o N) que se turnan en la pileta. Categoría por sumatoria de edades.</p>
          </label>
          <label className={`cursor-pointer rounded-xl p-4 ring-1 ${draft.type === 'INDIVIDUAL_Y_POSTAS' ? 'bg-brand-50 ring-brand-400' : 'ring-slate-200'}`}>
            <input type="radio" className="mr-2" checked={draft.type === 'INDIVIDUAL_Y_POSTAS'} onChange={() => set('type', 'INDIVIDUAL_Y_POSTAS')} />
            <span className="font-semibold">Pruebas individuales + postas</span>
            <p className="mt-1 text-xs text-slate-500">Cada nadador elige sus pruebas al inscribirse; las postas se arman aparte.</p>
          </label>
        </div>

        {draft.type === 'POSTA_AMERICANA' ? (
          <div className="grid gap-4 md:grid-cols-4">
            <Field label="Integrantes por equipo">
              <Select value={draft.teamSize} onChange={(e) => set('teamSize', Number(e.target.value))}>
                {TEAM_SIZE_OPTIONS.map((n) => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Duración de la posta (minutos)">
              <Input type="number" min={1} max={240} value={draft.postaDurationMinutes} onChange={(e) => set('postaDurationMinutes', Number(e.target.value))} />
            </Field>
            <Field label="Pasada por defecto">
              <Select value={draft.postaDefaultLegMeters} onChange={(e) => set('postaDefaultLegMeters', Number(e.target.value) as 50 | 100)}>
                <option value={50}>50 metros</option>
                <option value={100}>100 metros</option>
              </Select>
            </Field>
            <Field label="Dividir por sexo" hint="Ramas: masculina, femenina o mixta.">
              <Select value={draft.teamGenderMode} onChange={(e) => set('teamGenderMode', e.target.value as Draft['teamGenderMode'])}>
                <option value="NONE">No (categoría única)</option>
                <option value="SPLIT">Sí (masculina / femenina / mixta)</option>
              </Select>
            </Field>
          </div>
        ) : (
          <EventsEditor events={draft.events} onChange={(events) => set('events', events)} />
        )}
      </Card>

      {draft.type === 'INDIVIDUAL_Y_POSTAS' && (
        <Card title="Categorías individuales por edad" actions={<ResetButton onClick={() => set('individualAgeCategories', PRESET_INDIVIDUAL_AGE_CATEGORIES)} />}>
          <label className="mb-4 flex items-center gap-2 text-sm">
            <input type="checkbox" checked={draft.individualSplitByGender} onChange={(e) => set('individualSplitByGender', e.target.checked)} />
            Separar por sexo (femenino / masculino)
          </label>
          <RangeEditor<AgeCategory>
            rows={draft.individualAgeCategories}
            onChange={(rows) => set('individualAgeCategories', rows)}
            fields={[
              { key: 'name', label: 'Nombre', type: 'text' },
              { key: 'minAge', label: 'Edad mínima', type: 'number' },
              { key: 'maxAge', label: 'Edad máxima', type: 'number' },
            ]}
            newRow={() => ({ id: `cat-${Date.now()}`, name: 'Nueva categoría', minAge: 0, maxAge: 0 })}
          />
        </Card>
      )}

      <Card title="Categorías de posta por sumatoria de edades" actions={<ResetButton onClick={() => set('teamAgeCategories', PRESET_TEAM_AGE_CATEGORIES)} />}>
        <p className="mb-4 text-sm text-slate-600">
          Se suman las edades de todos los integrantes del equipo y ese total define la categoría.
        </p>
        <RangeEditor<TeamAgeCategory>
          rows={draft.teamAgeCategories}
          onChange={(rows) => set('teamAgeCategories', rows)}
          fields={[
            { key: 'minSumAge', label: 'Suma mínima', type: 'number' },
            { key: 'maxSumAge', label: 'Suma máxima', type: 'number' },
          ]}
          newRow={() => ({ id: `tcat-${Date.now()}`, name: '', minSumAge: 0, maxSumAge: 0 })}
          preview={(row) => formatTeamAgeRange(row)}
        />
      </Card>

      <div className="flex justify-end gap-2 pb-10">
        <Button variant="secondary" type="button" onClick={() => navigate(-1)}>
          Cancelar
        </Button>
        <Button type="submit" disabled={saving}>
          {saving ? 'Guardando…' : 'Guardar competencia'}
        </Button>
      </div>
    </form>
  );
}

function ResetButton({ onClick }: { onClick: () => void }) {
  return (
    <Button type="button" variant="secondary" size="sm" onClick={() => window.confirm('¿Reemplazar por el preset estándar?') && onClick()}>
      Cargar preset estándar
    </Button>
  );
}

interface RangeField<T> {
  key: keyof T & string;
  label: string;
  type: 'text' | 'number';
}

function RangeEditor<T extends { id: string }>({
  rows,
  onChange,
  fields,
  newRow,
  preview,
}: {
  rows: T[];
  onChange: (rows: T[]) => void;
  fields: RangeField<T>[];
  newRow: () => T;
  /** Rótulo de solo lectura calculado desde el rango (ej. categorías de posta). */
  preview?: (row: T) => string;
}) {
  function update(index: number, key: string, value: string) {
    const next = rows.map((row, i) => {
      if (i !== index) return row;
      const field = fields.find((f) => f.key === key);
      return { ...row, [key]: field?.type === 'number' ? Number(value) : value };
    });
    onChange(next);
  }

  return (
    <div className="space-y-2">
      {rows.length === 0 && <p className="text-sm text-slate-500">Sin categorías: no se clasifica por edad.</p>}
      {rows.map((row, index) => (
        <div key={row.id} className="grid items-end gap-2 md:grid-cols-[1fr_1fr_1fr_auto]">
          {fields.map((field) => (
            <Field key={field.key} label={field.label}>
              <Input
                type={field.type}
                value={String((row as Record<string, unknown>)[field.key] ?? '')}
                onChange={(e) => update(index, field.key, e.target.value)}
              />
            </Field>
          ))}
          {preview && (
            <div className="pb-2 text-sm">
              <span className="text-xs text-slate-500">Se muestra como</span>
              <p className="font-medium text-slate-800">{preview(row)}</p>
            </div>
          )}
          <Button type="button" variant="ghost" size="sm" className="text-rose-700" onClick={() => onChange(rows.filter((_, i) => i !== index))}>
            Quitar
          </Button>
        </div>
      ))}
      <Button type="button" variant="secondary" size="sm" onClick={() => onChange([...rows, newRow()])}>
        + Agregar categoría
      </Button>
    </div>
  );
}

function EventsEditor({ events, onChange }: { events: CompetitionEvent[]; onChange: (events: CompetitionEvent[]) => void }) {
  function add(event: CompetitionEvent) {
    const id = events.some((e) => e.id === event.id) ? `${event.id}-${Date.now()}` : event.id;
    onChange([...events, { ...event, id }]);
  }

  function update(index: number, patch: Partial<CompetitionEvent>) {
    onChange(events.map((e, i) => (i === index ? { ...e, ...patch } : e)));
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2">
        {QUICK_EVENTS.map((quick) => (
          <Button key={quick.label} type="button" variant="secondary" size="sm" onClick={() => add(quick.event)}>
            + {quick.label}
          </Button>
        ))}
        <Button type="button" variant="ghost" size="sm" onClick={() => add({ id: `prueba-${Date.now()}`, name: 'Nueva prueba', kind: 'INDIVIDUAL', distanceMeters: 50 })}>
          + Prueba personalizada
        </Button>
      </div>
      {events.length === 0 && <p className="text-sm text-slate-500">Agregá las pruebas individuales y postas de la competencia.</p>}
      {events.map((event, index) => (
        <div key={event.id} className="grid items-end gap-2 md:grid-cols-[2fr_1fr_1fr_1fr_auto]">
          <Field label="Nombre">
            <Input value={event.name} onChange={(e) => update(index, { name: e.target.value })} />
          </Field>
          <Field label="Tipo">
            <Select value={event.kind} onChange={(e) => update(index, { kind: e.target.value as CompetitionEvent['kind'] })}>
              <option value="INDIVIDUAL">Individual</option>
              <option value="POSTA">Posta</option>
            </Select>
          </Field>
          <Field label={event.kind === 'POSTA' ? 'Pasada (m)' : 'Distancia (m)'}>
            <Input type="number" min={25} value={event.distanceMeters} onChange={(e) => update(index, { distanceMeters: Number(e.target.value) })} />
          </Field>
          <Field label="Integrantes">
            <Input
              type="number"
              min={2}
              max={10}
              disabled={event.kind !== 'POSTA'}
              value={event.teamSize ?? ''}
              onChange={(e) => update(index, { teamSize: Number(e.target.value) })}
            />
          </Field>
          <Button type="button" variant="ghost" size="sm" className="text-rose-700" onClick={() => onChange(events.filter((_, i) => i !== index))}>
            Quitar
          </Button>
        </div>
      ))}
    </div>
  );
}
