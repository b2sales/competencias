import { useEffect, useState, type FormEvent } from 'react';
import type { TeacherInput } from '@competencias/shared';
import { api, errorMessage } from '../../api';
import { Alert, Badge, Button, Card, Field, Input, PageTitle, Spinner, Table, Td, Th } from '../../components/ui';

interface Teacher extends TeacherInput {
  id: string;
  createdAt: string;
}

const EMPTY: Omit<Teacher, 'id' | 'createdAt'> = { firstName: '', lastName: '', email: '', active: true };

export function TeachersPage() {
  const [teachers, setTeachers] = useState<Teacher[] | null>(null);
  const [form, setForm] = useState(EMPTY);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  async function load() {
    try {
      const data = await api.get<{ teachers: Teacher[] }>('/api/teachers');
      setTeachers(data.teachers);
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  useEffect(() => {
    load();
  }, []);

  function edit(teacher: Teacher) {
    setEditingId(teacher.id);
    setForm({ firstName: teacher.firstName, lastName: teacher.lastName, email: teacher.email, active: teacher.active });
    setError(null);
    setMessage(null);
  }

  function reset() {
    setEditingId(null);
    setForm(EMPTY);
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    setSaving(true);
    setError(null);
    setMessage(null);
    try {
      if (editingId) {
        await api.put(`/api/teachers/${editingId}`, form);
        setMessage('Profesor actualizado');
      } else {
        await api.post('/api/teachers', form);
        setMessage('Profesor cargado. Ya puede ingresar con su mail en /profesor/ingresar.');
      }
      reset();
      await load();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  async function toggleActive(teacher: Teacher) {
    try {
      await api.put(`/api/teachers/${teacher.id}`, {
        firstName: teacher.firstName,
        lastName: teacher.lastName,
        email: teacher.email,
        active: !teacher.active,
      });
      await load();
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  return (
    <>
      <PageTitle title="Profesores cronometristas" subtitle="Cargá a los profesores que cronometran las postas. Ingresan con su mail, sin contraseña." />
      <div className="grid gap-6 xl:grid-cols-[360px_1fr]">
        <Card title={editingId ? 'Editar profesor' : 'Nuevo profesor'}>
          <form onSubmit={submit} className="space-y-4">
            {error && <Alert>{error}</Alert>}
            {message && <Alert tone="green">{message}</Alert>}
            <Field label="Nombre">
              <Input required value={form.firstName} onChange={(e) => setForm({ ...form, firstName: e.target.value })} />
            </Field>
            <Field label="Apellido">
              <Input required value={form.lastName} onChange={(e) => setForm({ ...form, lastName: e.target.value })} />
            </Field>
            <Field label="Mail" hint="Acá le llega el código de 6 dígitos para ingresar.">
              <Input type="email" required value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
            </Field>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={form.active} onChange={(e) => setForm({ ...form, active: e.target.checked })} />
              Acceso activo
            </label>
            <div className="flex gap-2">
              {editingId && (
                <Button type="button" variant="secondary" onClick={reset}>
                  Cancelar
                </Button>
              )}
              <Button type="submit" disabled={saving}>
                {editingId ? 'Guardar cambios' : 'Cargar profesor'}
              </Button>
            </div>
          </form>
        </Card>

        <Card title={`Profesores (${teachers?.length ?? 0})`}>
          {!teachers ? (
            <Spinner />
          ) : teachers.length === 0 ? (
            <p className="py-8 text-center text-sm text-slate-500">Todavía no cargaste profesores.</p>
          ) : (
            <Table>
              <thead className="bg-slate-50">
                <tr>
                  <Th>Profesor</Th>
                  <Th>Mail</Th>
                  <Th>Estado</Th>
                  <Th className="text-right">Acciones</Th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {teachers.map((teacher) => (
                  <tr key={teacher.id}>
                    <Td className="font-medium">
                      {teacher.lastName}, {teacher.firstName}
                    </Td>
                    <Td>{teacher.email}</Td>
                    <Td>{teacher.active ? <Badge tone="green">Activo</Badge> : <Badge tone="rose">Desactivado</Badge>}</Td>
                    <Td className="text-right">
                      <Button variant="ghost" size="sm" onClick={() => edit(teacher)}>
                        Editar
                      </Button>
                      <Button variant="ghost" size="sm" onClick={() => toggleActive(teacher)}>
                        {teacher.active ? 'Desactivar' : 'Activar'}
                      </Button>
                    </Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          )}
        </Card>
      </div>
    </>
  );
}
