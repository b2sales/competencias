import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import type { Competition } from '@competencias/shared';
import { api, errorMessage } from '../../../api';
import { Alert, Badge, Button, Card, Spinner } from '../../../components/ui';

interface Teacher {
  id: string;
  firstName: string;
  lastName: string;
  email: string;
  active: boolean;
}

export function TimekeepersTab({ competition, onSaved }: { competition: Competition; onSaved: (c: Competition) => void }) {
  const [teachers, setTeachers] = useState<Teacher[] | null>(null);
  const [selected, setSelected] = useState<string[]>(competition.timekeeperIds);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    api
      .get<{ teachers: Teacher[] }>('/api/teachers')
      .then((data) => setTeachers(data.teachers))
      .catch((err) => setError(errorMessage(err)));
  }, []);

  function toggle(id: string) {
    setSelected((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  }

  async function save() {
    setSaving(true);
    setError(null);
    setMessage(null);
    try {
      await api.put(`/api/competitions/${competition.id}/timekeepers`, { teacherIds: selected });
      onSaved({ ...competition, timekeeperIds: selected });
      setMessage('Cronometristas asignados');
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-4">
      {error && <Alert>{error}</Alert>}
      {message && <Alert tone="green">{message}</Alert>}
      <Card
        title="Profesores que cronometran esta competencia"
        actions={
          <div className="flex gap-2">
            <Link to="/admin/profesores">
              <Button variant="secondary" size="sm">
                Gestionar profesores
              </Button>
            </Link>
            <Button size="sm" onClick={save} disabled={saving}>
              {saving ? 'Guardando…' : 'Guardar asignación'}
            </Button>
          </div>
        }
      >
        <p className="mb-4 text-sm text-slate-600">
          Cada profesor ingresa con su mail (código de 6 dígitos) en <strong>/profesor/ingresar</strong>. Solo ve esta competencia el día
          de la carrera y hasta el día siguiente.
        </p>
        {!teachers ? (
          <Spinner />
        ) : teachers.length === 0 ? (
          <p className="text-sm text-slate-500">
            Todavía no hay profesores cargados.{' '}
            <Link className="text-brand-700 underline" to="/admin/profesores">
              Cargá el primero
            </Link>
            .
          </p>
        ) : (
          <ul className="divide-y divide-slate-100 rounded-lg ring-1 ring-slate-200">
            {teachers.map((teacher) => (
              <li key={teacher.id} className="flex items-center justify-between gap-3 px-4 py-3">
                <label className="flex items-center gap-3">
                  <input type="checkbox" checked={selected.includes(teacher.id)} onChange={() => toggle(teacher.id)} disabled={!teacher.active} />
                  <span>
                    <span className="font-medium">
                      {teacher.lastName}, {teacher.firstName}
                    </span>
                    <span className="block text-xs text-slate-500">{teacher.email}</span>
                  </span>
                </label>
                {!teacher.active && <Badge tone="rose">Desactivado</Badge>}
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
