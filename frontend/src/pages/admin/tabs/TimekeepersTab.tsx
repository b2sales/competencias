import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import type { Competition, Team, TimekeeperRequest } from '@competencias/shared';
import { api, errorMessage } from '../../../api';
import { Alert, Badge, Button, Card, Spinner } from '../../../components/ui';
import { TimekeeperLinkCard } from '../components/TimekeeperLinkCard';
import { personName, scheduleLabel, type TeamLockInfo, type ViewPayload, type ViewTeam } from '../../timekeeper/types';

const LOCKS_REFRESH_MS = 10_000;

export function TimekeepersTab({ competition, onSaved }: { competition: Competition; onSaved: (c: Competition) => void }) {
  const [teams, setTeams] = useState<Team[] | null>(null);
  const [locks, setLocks] = useState<TeamLockInfo[]>([]);
  const [requests, setRequests] = useState<TimekeeperRequest[]>([]);
  // Asignación de carriles: persona elegida, equipos con su serie y casillas marcadas.
  const [assigning, setAssigning] = useState<TimekeeperRequest | null>(null);
  const [viewTeams, setViewTeams] = useState<ViewTeam[] | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [savingLanes, setSavingLanes] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const code = competition.timekeeperCode ?? '';
  const loginUrl = `${window.location.origin}/profesor/ingresar`;

  const loadLocks = useCallback(async () => {
    try {
      const data = await api.get<{ locks: TeamLockInfo[] }>(`/api/competitions/${competition.id}/locks`);
      setLocks(data.locks);
    } catch {
      // Si falla un refresco se conserva lo último que se mostró.
    }
  }, [competition.id]);

  const loadRequests = useCallback(async () => {
    try {
      const data = await api.get<{ requests: TimekeeperRequest[] }>(
        `/api/competitions/${competition.id}/timekeepers/requests`,
      );
      setRequests(data.requests);
    } catch {
      // Si falla un refresco se conserva lo último que se mostró.
    }
  }, [competition.id]);

  useEffect(() => {
    api
      .get<{ teams: Team[] }>(`/api/competitions/${competition.id}/teams`)
      .then((data) => setTeams(data.teams))
      .catch((err) => setError(errorMessage(err)));
    void loadLocks();
    void loadRequests();
    const timer = setInterval(() => {
      void loadLocks();
      void loadRequests();
    }, LOCKS_REFRESH_MS);
    return () => clearInterval(timer);
  }, [competition.id, loadLocks, loadRequests]);

  async function openAssign(request: TimekeeperRequest) {
    setAssigning(request);
    setSelected(new Set(request.teamIds));
    setError(null);
    try {
      const data = await api.get<ViewPayload>(`/api/competitions/${competition.id}/timekeeper-view`);
      setViewTeams(data.teams);
    } catch (err) {
      setError(errorMessage(err));
      setAssigning(null);
    }
  }

  function toggleTeam(teamId: string) {
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(teamId)) next.delete(teamId);
      else next.add(teamId);
      return next;
    });
  }

  /** Marca (o desmarca si ya estaban todos) los equipos de una serie. */
  function toggleGroup(teamIds: string[]) {
    setSelected((current) => {
      const next = new Set(current);
      const allMarked = teamIds.every((id) => next.has(id));
      for (const id of teamIds) {
        if (allMarked) next.delete(id);
        else next.add(id);
      }
      return next;
    });
  }

  async function saveLanes() {
    if (!assigning) return;
    setSavingLanes(true);
    setError(null);
    try {
      const data = await api.put<{ requests: TimekeeperRequest[] }>(
        `/api/competitions/${competition.id}/timekeepers/${assigning.sessionId}/teams`,
        { teamIds: [...selected] },
      );
      setRequests(data.requests);
      setMessage(`Carriles de ${personName(assigning)} guardados`);
      setAssigning(null);
      await loadLocks();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSavingLanes(false);
    }
  }

  async function decide(request: TimekeeperRequest, action: 'approve' | 'revoke') {
    const name = `${request.firstName} ${request.lastName}`;
    if (action === 'revoke' && !window.confirm(`¿Quitarle el acceso a ${name}? Se liberan los equipos que tenga reservados.`)) return;
    setError(null);
    try {
      const data = await api.post<{ requests: TimekeeperRequest[] }>(
        `/api/competitions/${competition.id}/timekeepers/${request.sessionId}/${action}`,
      );
      setRequests(data.requests);
      if (action === 'revoke') await loadLocks();
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  async function copy(text: string, done: string) {
    try {
      await navigator.clipboard.writeText(text);
      setMessage(done);
    } catch {
      setError('No se pudo copiar. Seleccionalo y copialo a mano.');
    }
  }

  async function regenerate() {
    const confirmed = window.confirm(
      'Se genera un código nuevo y el anterior deja de servir para ingresar. Quienes ya ingresaron siguen con su sesión. ¿Continuar?',
    );
    if (!confirmed) return;
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const data = await api.post<{ timekeeperCode: string }>(`/api/competitions/${competition.id}/timekeeper-code`);
      onSaved({ ...competition, timekeeperCode: data.timekeeperCode });
      setMessage('Código nuevo generado');
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function release(team: Team) {
    const lock = locks.find((l) => l.teamId === team.id);
    const confirmed = window.confirm(
      `¿Liberar "${team.name}"${lock ? ` (lo cronometra ${personName(lock)})` : ''}? Otra persona va a poder tomarlo.`,
    );
    if (!confirmed) return;
    setError(null);
    try {
      await api.del(`/api/competitions/${competition.id}/teams/${team.id}/lock`);
      await loadLocks();
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  const lockByTeam = new Map(locks.map((l) => [l.teamId, l]));
  const teamNameById = new Map((teams ?? []).map((t) => [t.id, t.name]));
  /** Quién tiene hoy cada equipo asignado (para avisar al pasarlo a otra persona). */
  const ownerByTeam = new Map<string, TimekeeperRequest>();
  for (const request of requests) for (const teamId of request.teamIds) ownerByTeam.set(teamId, request);

  // Equipos agrupados por serie y ordenados por carril.
  const groups = (() => {
    const map = new Map<string, { label: string; order: number; teams: ViewTeam[] }>();
    for (const team of viewTeams ?? []) {
      const key = team.schedule?.heatId ?? 'sin-serie';
      const heat = team.schedule;
      const label = heat ? (heat.name || (heat.startTime ? `Serie ${heat.startTime}` : `Serie ${heat.order}`)) : 'Sin serie asignada';
      const group = map.get(key) ?? { label, order: heat?.order ?? 9999, teams: [] };
      group.teams.push(team);
      map.set(key, group);
    }
    return [...map.values()]
      .sort((a, b) => a.order - b.order)
      .map((group) => ({
        ...group,
        teams: group.teams.sort((a, b) => (a.schedule?.lane ?? 99) - (b.schedule?.lane ?? 99) || a.name.localeCompare(b.name)),
      }));
  })();

  return (
    <div className="space-y-4">
      {error && <Alert>{error}</Alert>}
      {message && <Alert tone="green">{message}</Alert>}

      {competition.external && <TimekeeperLinkCard code={code} competitionName={competition.name} />}

      <Card
        title="Código de ingreso de cronometristas"
        actions={
          <div className="flex gap-2">
            <Button size="sm" variant="secondary" onClick={() => copy(code, 'Código copiado')} disabled={!code}>
              Copiar código
            </Button>
            <Button size="sm" variant="secondary" onClick={regenerate} disabled={busy}>
              Generar uno nuevo
            </Button>
          </div>
        }
      >
        <div className="flex flex-col items-center gap-2 rounded-xl bg-brand-50 py-6">
          <p className="text-xs font-semibold uppercase tracking-wide text-brand-700">Código de la competencia</p>
          <p className="select-all font-mono text-5xl font-extrabold tracking-widest text-navy">{code || '…'}</p>
        </div>
        <ol className="mt-4 list-decimal space-y-1 pl-5 text-sm text-slate-600">
          <li>
            Cada cronometrista entra a{' '}
            <button type="button" className="font-semibold text-brand-700 underline" onClick={() => copy(loginUrl, 'Link copiado')}>
              {loginUrl}
            </button>{' '}
            desde su celular.
          </li>
          <li>Escribe el código (no distingue mayúsculas) y su nombre y apellido. No necesita mail ni cuenta.</li>
          <li>
            {competition.external
              ? 'En una competencia externa quien entra con el código queda aprobado en el momento. Podés quitarle el acceso más abajo.'
              : 'El código solo da entrada: vos tenés que aprobar a cada persona (más abajo) para que pueda cronometrar.'}
          </li>
          <li>
            {competition.external ? 'Elige uno o más equipos y los cronometra juntos.' : 'Elige el equipo (carril) que va a cronometrar.'} Su nombre queda registrado junto a los tiempos. Si otra persona ya lo cronometra,
            ve lo mismo en solo lectura.
          </li>
        </ol>
        <p className="mt-3 text-xs text-slate-500">
          El código funciona el día de la competencia y hasta el final del día siguiente. Podés compartirlo con todos los cronometristas que necesites.
        </p>
      </Card>

      <Card title="Cronometristas">
        {requests.length === 0 ? (
          <p className="text-sm text-slate-500">Nadie ingresó todavía con el código. Las solicitudes aparecen acá.</p>
        ) : (
          <ul className="divide-y divide-slate-100 rounded-lg ring-1 ring-slate-200">
            {requests.map((request) => (
              <li key={request.sessionId} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                <div className="flex items-center gap-2">
                  <p className="font-medium">{personName(request)}</p>
                  {request.status === 'PENDING' && <Badge tone="amber">Pide ingresar</Badge>}
                  {request.status === 'APPROVED' && <Badge tone="green">Aprobado</Badge>}
                  {request.status === 'REVOKED' && <Badge>Sin acceso</Badge>}
                  {request.status === 'APPROVED' &&
                    request.teamIds.map((teamId) => (
                      <Badge key={teamId} tone="sky">
                        {teamNameById.get(teamId) ?? 'Equipo'}
                      </Badge>
                    ))}
                </div>
                <div className="flex gap-2">
                  {request.status === 'APPROVED' && !competition.external && (
                    <Button size="sm" variant="secondary" onClick={() => openAssign(request)}>
                      Carriles{request.teamIds.length > 0 ? ` (${request.teamIds.length})` : ''}
                    </Button>
                  )}
                  {request.status !== 'APPROVED' && (
                    <Button size="sm" onClick={() => decide(request, 'approve')}>
                      Aprobar
                    </Button>
                  )}
                  {request.status !== 'REVOKED' && (
                    <Button size="sm" variant="ghost" className="text-rose-700" onClick={() => decide(request, 'revoke')}>
                      {request.status === 'PENDING' ? 'Rechazar' : 'Quitar acceso'}
                    </Button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>

      {assigning && (
        <Card
          title={`Carriles de ${personName(assigning)}`}
          actions={
            <div className="flex gap-2">
              <Button size="sm" variant="ghost" onClick={() => setAssigning(null)} disabled={savingLanes}>
                Cancelar
              </Button>
              <Button size="sm" onClick={saveLanes} disabled={savingLanes || !viewTeams}>
                {savingLanes ? 'Guardando…' : 'Guardar carriles'}
              </Button>
            </div>
          }
        >
          {!viewTeams ? (
            <Spinner />
          ) : viewTeams.length === 0 ? (
            <p className="text-sm text-slate-500">Todavía no hay equipos armados.</p>
          ) : (
            <div className="space-y-4">
              <p className="text-sm text-slate-600">
                Marcá los equipos que cronometra esta persona. Solo ella (y vos) podrá cargar sus tiempos; el resto los ve en solo
                lectura. Si desmarcás todos, vuelve a valer "el primero que llega".
              </p>
              {groups.map((group) => {
                const ids = group.teams.map((t) => t.id);
                const allMarked = ids.every((id) => selected.has(id));
                return (
                  <div key={group.label}>
                    <div className="mb-1 flex items-center justify-between">
                      <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">{group.label}</p>
                      <Button size="sm" variant="ghost" onClick={() => toggleGroup(ids)}>
                        {allMarked ? 'Desmarcar toda la serie' : 'Marcar toda la serie'}
                      </Button>
                    </div>
                    <ul className="divide-y divide-slate-100 rounded-lg ring-1 ring-slate-200">
                      {group.teams.map((team) => {
                        const owner = ownerByTeam.get(team.id);
                        const otherOwner = owner && owner.sessionId !== assigning.sessionId ? owner : null;
                        return (
                          <li key={team.id}>
                            <label className="flex cursor-pointer items-center gap-3 px-4 py-2">
                              <input
                                type="checkbox"
                                className="h-5 w-5"
                                checked={selected.has(team.id)}
                                onChange={() => toggleTeam(team.id)}
                              />
                              <span className="flex-1">
                                <span className="font-medium">{team.name}</span>
                                <span className="ml-2 text-xs text-slate-500">
                                  {team.schedule ? scheduleLabel(team.schedule) : `${team.members.length} integrantes`}
                                </span>
                              </span>
                              {otherOwner && selected.has(team.id) && (
                                <span className="text-xs text-amber-700">Hoy es de {personName(otherOwner)}: se le va a quitar</span>
                              )}
                              {otherOwner && !selected.has(team.id) && (
                                <span className="text-xs text-slate-500">Asignado a {personName(otherOwner)}</span>
                              )}
                            </label>
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                );
              })}
            </div>
          )}
        </Card>
      )}

      <Card title="Equipos y cronometristas">
        {!teams ? (
          <Spinner />
        ) : teams.length === 0 ? (
          <p className="text-sm text-slate-500">Todavía no hay equipos armados.</p>
        ) : (
          <ul className="divide-y divide-slate-100 rounded-lg ring-1 ring-slate-200">
            {teams.map((team) => {
              const lock = lockByTeam.get(team.id);
              return (
                <li key={team.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                  <div>
                    <p className="font-medium">{team.name}</p>
                    <p className="text-xs text-slate-500">{team.members.length} integrantes</p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {lock ? <Badge tone="amber">Cronometra {personName(lock)}</Badge> : <Badge>Sin cronometrista</Badge>}
                    <Link to={`/admin/competencias/${competition.id}/cronometro?team=${team.id}`}>
                      <Button size="sm" variant="secondary">
                        Abrir
                      </Button>
                    </Link>
                    {lock && (
                      <Button size="sm" variant="ghost" className="text-rose-700" onClick={() => release(team)}>
                        Liberar
                      </Button>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
        <p className="mt-3 text-xs text-slate-500">
          Se actualiza solo. Si un celular se queda sin batería o sin señal, el equipo se libera solo en 1 minuto, o podés liberarlo acá.
        </p>
      </Card>
    </div>
  );
}
