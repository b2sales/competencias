import { useEffect, useMemo, useState } from 'react';
import type { Competition, Registration, Team } from '@competencias/shared';
import {
  POSTA_AMERICANA_EVENT_ID,
  findTeamAgeCategory,
  formatSwimTime,
  formatTeamAgeRange,
  teamGenderCategory,
  type LegDistance,
} from '@competencias/shared';
import { api, errorMessage } from '../../../api';
import { Alert, Badge, Button, Card, Field, Input, Select, Spinner, Table, Td, Th } from '../../../components/ui';
import { genderCategoryLabel, genderLabel } from '../../../format';

interface PostaOption {
  id: string;
  name: string;
  size: number;
  legMeters: LegDistance;
}

interface BuilderMember {
  dni: string;
  legMeters: LegDistance;
}

interface Builder {
  editingId: string | null;
  name: string;
  members: BuilderMember[];
}

const EMPTY_BUILDER: Builder = { editingId: null, name: '', members: [] };

function postaOptions(competition: Competition): PostaOption[] {
  if (competition.type === 'POSTA_AMERICANA') {
    return [
      {
        id: POSTA_AMERICANA_EVENT_ID,
        name: `Posta americana (${competition.teamSize})`,
        size: competition.teamSize,
        legMeters: competition.postaDefaultLegMeters,
      },
    ];
  }
  return competition.events
    .filter((e) => e.kind === 'POSTA')
    .map((e) => ({
      id: e.id,
      name: `${e.name}`,
      size: e.teamSize ?? competition.teamSize,
      legMeters: (e.distanceMeters === 100 ? 100 : 50) as LegDistance,
    }));
}

/** Propuesta de equipos balanceados por tiempo de 50m (serpentina), respetando la rama por sexo. */
export function suggestTeams(pool: Registration[], size: number, genderMode: Competition['teamGenderMode']): Registration[][] {
  const sorted = [...pool].sort((a, b) => (a.time50mFreeMs ?? Infinity) - (b.time50mFreeMs ?? Infinity));
  const groups = genderMode === 'SPLIT' ? [sorted.filter((r) => r.gender === 'M'), sorted.filter((r) => r.gender === 'F')] : [sorted];
  const teams: Registration[][] = [];
  for (const list of groups) {
    const count = Math.floor(list.length / size);
    if (count === 0) continue;
    const buckets: Registration[][] = Array.from({ length: count }, () => []);
    list.slice(0, count * size).forEach((registration, index) => {
      const row = Math.floor(index / count);
      const col = index % count;
      buckets[row % 2 === 0 ? col : count - 1 - col].push(registration);
    });
    teams.push(...buckets);
  }
  return teams;
}

export function TeamsTab({ competition, onChanged }: { competition: Competition; onChanged: () => void }) {
  const options = useMemo(() => postaOptions(competition), [competition]);
  const [eventId, setEventId] = useState(options[0]?.id ?? '');
  const [registrations, setRegistrations] = useState<Registration[] | null>(null);
  const [teams, setTeams] = useState<Team[] | null>(null);
  const [builder, setBuilder] = useState<Builder>(EMPTY_BUILDER);
  const [search, setSearch] = useState('');
  const [gender, setGender] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [suggestion, setSuggestion] = useState<{ teams: Registration[][]; leftover: number } | null>(null);

  const option = options.find((o) => o.id === eventId) ?? options[0];

  async function load() {
    try {
      const [regs, teamList] = await Promise.all([
        api.get<{ registrations: Registration[] }>(`/api/competitions/${competition.id}/registrations`),
        api.get<{ teams: Team[] }>(`/api/competitions/${competition.id}/teams`),
      ]);
      setRegistrations(regs.registrations);
      setTeams(teamList.teams);
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [competition.id]);

  useEffect(() => {
    setBuilder(EMPTY_BUILDER);
    setSuggestion(null);
  }, [eventId]);

  const byDni = useMemo(() => new Map((registrations ?? []).map((r) => [r.dni, r])), [registrations]);
  const eventTeams = useMemo(() => (teams ?? []).filter((t) => t.eventId === eventId), [teams, eventId]);

  const takenDnis = useMemo(() => {
    const taken = new Set<string>();
    for (const team of eventTeams) {
      if (team.id === builder.editingId) continue;
      team.members.forEach((m) => taken.add(m.dni));
    }
    return taken;
  }, [eventTeams, builder.editingId]);

  const inBuilder = new Set(builder.members.map((m) => m.dni));

  const eligible = useMemo(() => {
    return (registrations ?? []).filter((r) => {
      if (competition.type === 'INDIVIDUAL_Y_POSTAS' && !r.selectedEventIds.includes(eventId)) return false;
      return true;
    });
  }, [registrations, competition.type, eventId]);

  const available = useMemo(() => {
    const term = search.trim().toLowerCase();
    return eligible
      .filter((r) => !takenDnis.has(r.dni) && !inBuilder.has(r.dni))
      .filter((r) => !gender || r.gender === gender)
      .filter((r) => !term || `${r.firstName} ${r.lastName} ${r.dni}`.toLowerCase().includes(term))
      .sort((a, b) => (a.time50mFreeMs ?? Infinity) - (b.time50mFreeMs ?? Infinity));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [eligible, takenDnis, builder.members, search, gender]);

  // Métricas en vivo del equipo que se está armando.
  const members = builder.members.map((m) => byDni.get(m.dni)).filter(Boolean) as Registration[];
  const totalAge = members.reduce((acc, r) => acc + r.computedAge, 0);
  const ageCategory = findTeamAgeCategory(totalAge, competition.teamAgeCategories);
  const genderCat = teamGenderCategory(members.map((m) => m.gender), competition.teamGenderMode);
  const times = members.map((m) => m.time50mFreeMs).filter((t): t is number => t !== null);
  const avgTime = times.length ? Math.round(times.reduce((a, b) => a + b, 0) / times.length) : null;
  const size = option?.size ?? 0;
  const missing = size - builder.members.length;

  function addMember(registration: Registration) {
    if (!option) return;
    if (builder.members.length >= size) {
      setError(`El equipo ya tiene ${size} integrantes. Quitá a alguien para sumar otro.`);
      return;
    }
    setError(null);
    setBuilder((b) => ({ ...b, members: [...b.members, { dni: registration.dni, legMeters: option.legMeters }] }));
  }

  function moveMember(index: number, direction: -1 | 1) {
    setBuilder((b) => {
      const target = index + direction;
      if (target < 0 || target >= b.members.length) return b;
      const next = [...b.members];
      [next[index], next[target]] = [next[target], next[index]];
      return { ...b, members: next };
    });
  }

  function toggleLeg(index: number) {
    setBuilder((b) => ({
      ...b,
      members: b.members.map((m, i) => (i === index ? { ...m, legMeters: m.legMeters === 50 ? 100 : 50 } : m)),
    }));
  }

  function removeMember(index: number) {
    setBuilder((b) => ({ ...b, members: b.members.filter((_, i) => i !== index) }));
  }

  function editTeam(team: Team) {
    setError(null);
    setMessage(null);
    setBuilder({
      editingId: team.id,
      name: team.name,
      members: [...team.members]
        .sort((a, b) => a.order - b.order)
        .map((m) => ({ dni: m.dni, legMeters: m.legMeters })),
    });
  }

  async function saveBuilder() {
    if (!option) return;
    if (builder.members.length !== size) {
      setError(`Faltan ${size - builder.members.length} integrantes para completar la ${option.name.toLowerCase()}.`);
      return;
    }
    setSaving(true);
    setError(null);
    setMessage(null);
    const body = {
      name: builder.name.trim() || undefined,
      eventId: option.id,
      members: builder.members,
    };
    try {
      if (builder.editingId) {
        await api.put(`/api/competitions/${competition.id}/teams/${builder.editingId}`, body);
        setMessage('Equipo actualizado');
      } else {
        await api.post(`/api/competitions/${competition.id}/teams`, body);
        setMessage('Equipo creado');
      }
      setBuilder(EMPTY_BUILDER);
      await load();
      onChanged();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  async function deleteTeam(team: Team) {
    if (!window.confirm(`¿Eliminar "${team.name}"? Si ya tiene pasadas cargadas, también se borran.`)) return;
    try {
      await api.del(`/api/competitions/${competition.id}/teams/${team.id}`);
      if (builder.editingId === team.id) setBuilder(EMPTY_BUILDER);
      await load();
      onChanged();
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  function buildSuggestion() {
    if (!option) return;
    const pool = available;
    const teamsSuggested = suggestTeams(pool, option.size, competition.teamGenderMode);
    const used = teamsSuggested.reduce((acc, t) => acc + t.length, 0);
    setSuggestion({ teams: teamsSuggested, leftover: pool.length - used });
    setMessage(null);
  }

  async function createSuggested() {
    if (!suggestion || !option) return;
    setSaving(true);
    setError(null);
    const existingCount = eventTeams.length;
    let created = 0;
    const skipped: string[] = [];
    try {
      for (const [index, group] of suggestion.teams.entries()) {
        const total = group.reduce((acc, r) => acc + r.computedAge, 0);
        if (competition.teamAgeCategories.length > 0 && !findTeamAgeCategory(total, competition.teamAgeCategories)) {
          skipped.push(`Equipo ${existingCount + index + 1} (suma ${total})`);
          continue;
        }
        await api.post(`/api/competitions/${competition.id}/teams`, {
          name: `Equipo ${existingCount + created + 1}`,
          eventId: option.id,
          members: group.map((r) => ({ dni: r.dni, legMeters: option.legMeters })),
        });
        created++;
      }
      setSuggestion(null);
      setMessage(
        `Se crearon ${created} equipos.` + (skipped.length ? ` Fuera de categoría de edad (no creados): ${skipped.join(', ')}.` : ''),
      );
      await load();
      onChanged();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  if (!option) {
    return <Alert tone="amber">Esta competencia no tiene postas configuradas. Agregalas en Editar competencia.</Alert>;
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-3">
        <Field label="Prueba">
          <Select value={eventId} onChange={(e) => setEventId(e.target.value)} className="min-w-64">
            {options.map((o) => (
              <option key={o.id} value={o.id}>
                {o.name} · pasada {o.legMeters} m
              </option>
            ))}
          </Select>
        </Field>
        <p className="text-sm text-slate-600">
          Integrantes por equipo: <strong>{option.size}</strong> · Sumatoria de edades y rama se calculan en vivo.
        </p>
      </div>

      {error && <Alert>{error}</Alert>}
      {message && <Alert tone="green">{message}</Alert>}

      <div className="grid gap-6 xl:grid-cols-[1fr_1fr]">
        {/* Disponibles */}
        <Card
          title={`Disponibles (${available.length})`}
          actions={
            <Button variant="secondary" size="sm" onClick={buildSuggestion} disabled={available.length < option.size}>
              Sugerir equipos balanceados
            </Button>
          }
        >
          <div className="mb-3 grid gap-2 md:grid-cols-2">
            <Input placeholder="Buscar nombre o DNI" value={search} onChange={(e) => setSearch(e.target.value)} />
            <Select value={gender} onChange={(e) => setGender(e.target.value)}>
              <option value="">Todos los sexos</option>
              <option value="F">Femeninos</option>
              <option value="M">Masculinos</option>
            </Select>
          </div>

          {!registrations ? (
            <Spinner />
          ) : (
            <ul className="max-h-[480px] divide-y divide-slate-100 overflow-y-auto rounded-lg ring-1 ring-slate-200">
              {available.map((r) => (
                <li key={r.dni} className="flex items-center justify-between gap-3 px-3 py-2 hover:bg-slate-50">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium">
                      {r.lastName}, {r.firstName}
                    </p>
                    <p className="text-xs text-slate-500">
                      {genderLabel(r.gender)} · {r.computedAge} años · {r.individualCategoryName ?? 'sin categoría'} · 50m:{' '}
                      <span className="font-mono">{formatSwimTime(r.time50mFreeMs)}</span>
                    </p>
                  </div>
                  <Button size="sm" variant="secondary" onClick={() => addMember(r)} disabled={builder.members.length >= size}>
                    Sumar
                  </Button>
                </li>
              ))}
              {available.length === 0 && <li className="px-3 py-6 text-center text-sm text-slate-500">No hay nadadores disponibles con estos filtros.</li>}
            </ul>
          )}

          {suggestion && (
            <div className="mt-4 space-y-3 rounded-xl bg-brand-50 p-4 ring-1 ring-brand-200">
              <div className="flex items-center justify-between">
                <p className="font-semibold text-brand-900">
                  Propuesta: {suggestion.teams.length} equipos · {suggestion.leftover} sin equipo
                </p>
                <div className="flex gap-2">
                  <Button size="sm" variant="ghost" onClick={() => setSuggestion(null)}>
                    Descartar
                  </Button>
                  <Button size="sm" onClick={createSuggested} disabled={saving || suggestion.teams.length === 0}>
                    Crear estos equipos
                  </Button>
                </div>
              </div>
              <ol className="list-decimal space-y-1 pl-5 text-sm">
                {suggestion.teams.map((group, index) => {
                  const total = group.reduce((acc, r) => acc + r.computedAge, 0);
                  const cat = findTeamAgeCategory(total, competition.teamAgeCategories);
                  const genders = teamGenderCategory(group.map((r) => r.gender), competition.teamGenderMode);
                  return (
                    <li key={index}>
                      <span className="font-medium">Equipo {eventTeams.length + index + 1}</span>{' '}
                      <span className="text-slate-600">
                        · suma {total} · {cat ? cat.name : <span className="text-rose-700">fuera de categoría</span>} · {genderCategoryLabel(genders)}
                      </span>
                      <div className="text-slate-700">{group.map((r) => `${r.firstName} ${r.lastName}`).join(', ')}</div>
                    </li>
                  );
                })}
              </ol>
            </div>
          )}
        </Card>

        {/* Armado */}
        <Card
          title={builder.editingId ? 'Editando equipo' : 'Armar equipo'}
          actions={
            builder.editingId ? (
              <Button variant="ghost" size="sm" onClick={() => setBuilder(EMPTY_BUILDER)}>
                Nuevo equipo
              </Button>
            ) : undefined
          }
        >
          <div className="space-y-4">
            <Field label="Nombre del equipo" hint="Si lo dejás vacío se asigna un nombre automático.">
              <Input value={builder.name} onChange={(e) => setBuilder((b) => ({ ...b, name: e.target.value }))} placeholder="Ej. Tiburones A" />
            </Field>

            <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
              <Metric label="Integrantes" value={`${builder.members.length} / ${size}`} tone={missing === 0 ? 'green' : 'slate'} />
              <Metric label="Sumatoria de edades" value={String(totalAge)} />
              <Metric
                label="Categoría de posta"
                value={ageCategory ? formatTeamAgeRange(ageCategory) : competition.teamAgeCategories.length ? 'Fuera de rango' : 'Sin categorías'}
                tone={ageCategory || competition.teamAgeCategories.length === 0 ? 'green' : 'rose'}
              />
              <Metric label="Rama" value={genderCategoryLabel(genderCat)} hint={avgTime !== null ? `50m prom. ${formatSwimTime(avgTime)}` : undefined} />
            </div>

            {ageCategory && (
              <p className="text-xs text-slate-500">
                Rango de la categoría: {ageCategory.minSumAge} a {ageCategory.maxSumAge}. Margen: {ageCategory.maxSumAge - totalAge} años.
              </p>
            )}

            <div className="space-y-2">
              <p className="text-sm font-medium text-slate-700">Orden de salida (1° sale primero; luego 2°, 3°… y vuelve el 1°)</p>
              {builder.members.length === 0 && <p className="text-sm text-slate-500">Sumá nadadores desde la lista de disponibles.</p>}
              <ol className="space-y-2">
                {builder.members.map((m, index) => {
                  const r = byDni.get(m.dni);
                  return (
                    <li key={m.dni} className="flex flex-wrap items-center gap-2 rounded-lg bg-white p-2 ring-1 ring-slate-200">
                      <span className="flex h-7 w-7 items-center justify-center rounded-full bg-brand-600 text-sm font-bold text-white">{index + 1}</span>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-medium">{r ? `${r.lastName}, ${r.firstName}` : m.dni}</p>
                        <p className="text-xs text-slate-500">
                          {r ? `${r.computedAge} años · ${genderLabel(r.gender)} · 50m ${formatSwimTime(r.time50mFreeMs)}` : ''}
                        </p>
                      </div>
                      <Button size="sm" variant="ghost" onClick={() => toggleLeg(index)} title="Cambiar distancia de su pasada">
                        Pasada {m.legMeters} m
                      </Button>
                      <Button size="sm" variant="ghost" onClick={() => moveMember(index, -1)} disabled={index === 0}>
                        ↑
                      </Button>
                      <Button size="sm" variant="ghost" onClick={() => moveMember(index, 1)} disabled={index === builder.members.length - 1}>
                        ↓
                      </Button>
                      <Button size="sm" variant="ghost" className="text-rose-700" onClick={() => removeMember(index)}>
                        Quitar
                      </Button>
                    </li>
                  );
                })}
              </ol>
            </div>

            <div className="flex justify-end gap-2">
              {builder.members.length > 0 && (
                <Button variant="secondary" onClick={() => setBuilder(EMPTY_BUILDER)}>
                  Vaciar
                </Button>
              )}
              <Button onClick={saveBuilder} disabled={saving || missing !== 0}>
                {builder.editingId ? 'Guardar cambios' : 'Crear equipo'}
              </Button>
            </div>
          </div>
        </Card>
      </div>

      <Card title={`Equipos de la prueba (${eventTeams.length})`}>
        {!teams ? (
          <Spinner />
        ) : eventTeams.length === 0 ? (
          <p className="py-6 text-center text-sm text-slate-500">Todavía no hay equipos para esta prueba.</p>
        ) : (
          <Table>
            <thead className="bg-slate-50">
              <tr>
                <Th>Equipo</Th>
                <Th>Integrantes (orden de salida)</Th>
                <Th>Suma edades</Th>
                <Th>Categoría</Th>
                <Th>Rama</Th>
                <Th>Pasadas</Th>
                <Th className="text-right">Acciones</Th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {eventTeams.map((team) => {
                const isIncomplete = team.members.length < option.size;
                return (
                <tr key={team.id} className={`align-top hover:bg-slate-50 ${isIncomplete ? 'bg-amber-50/60' : ''}`}>
                  <Td className="font-semibold">
                    <div>{team.name}</div>
                    {isIncomplete && (
                      <div className="mt-1">
                        <Badge tone="rose">
                          Incompleto ({team.members.length}/{option.size})
                        </Badge>
                      </div>
                    )}
                  </Td>
                  <Td className="whitespace-normal">
                    <ol className="list-decimal pl-4 text-xs text-slate-700">
                      {[...team.members]
                        .sort((a, b) => a.order - b.order)
                        .map((m) => (
                          <li key={m.dni}>
                            {m.firstName} {m.lastName} ({m.age}) · {m.legMeters} m
                          </li>
                        ))}
                    </ol>
                  </Td>
                  <Td>{team.totalAge}</Td>
                  <Td>{team.ageCategoryName ? <Badge tone="sky">{team.ageCategoryName}</Badge> : <Badge tone="rose">Sin categoría</Badge>}</Td>
                  <Td>{genderCategoryLabel(team.genderCategory)}</Td>
                  <Td>{team.members.length}</Td>
                  <Td className="text-right">
                    <Button variant="ghost" size="sm" onClick={() => editTeam(team)}>
                      Editar
                    </Button>
                    <Button variant="ghost" size="sm" className="text-rose-700" onClick={() => deleteTeam(team)}>
                      Eliminar
                    </Button>
                  </Td>
                </tr>
                );
              })}
            </tbody>
          </Table>
        )}
      </Card>
    </div>
  );
}

function Metric({ label, value, hint, tone = 'slate' }: { label: string; value: string; hint?: string; tone?: 'slate' | 'green' | 'rose' }) {
  const toneClass = tone === 'green' ? 'ring-emerald-300 bg-emerald-50' : tone === 'rose' ? 'ring-rose-300 bg-rose-50' : 'ring-slate-200 bg-white';
  return (
    <div className={`rounded-lg p-3 ring-1 ${toneClass}`}>
      <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">{label}</p>
      <p className="mt-1 text-base font-bold text-slate-900">{value}</p>
      {hint && <p className="text-xs text-slate-500">{hint}</p>}
    </div>
  );
}