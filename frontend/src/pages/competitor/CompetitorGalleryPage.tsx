import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import type { MeDashboard, MeStatus } from '@competencias/shared';
import { api, errorMessage } from '../../api';
import { CompetitionGallery } from '../../components/CompetitionGallery';
import { Alert, Spinner } from '../../components/ui';

/** Abre la galería de una competencia desde el link compartido. Pide cuenta vinculada e inscripción. */
export function CompetitorGalleryPage() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const [name, setName] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const status = await api.get<MeStatus>('/api/me');
        if (!status.linked) {
          navigate('/competidor/vincular', { replace: true });
          return;
        }
        const dashboard = await api.get<MeDashboard>('/api/me/dashboard');
        const participation = dashboard.participations.find((p) => p.competitionId === id);
        if (!participation) {
          if (active) setError('No estás inscripto en esa competencia.');
          return;
        }
        if (active) setName(participation.competitionName);
        await api.post(`/api/me/competitions/${id}/gallery-seen`).catch(() => undefined);
      } catch (err) {
        if (active) setError(errorMessage(err));
      }
    })();
    return () => {
      active = false;
    };
  }, [id, navigate]);

  return (
    <div className="min-h-screen bg-slate-50">
      <header className="flex items-center justify-between bg-white px-4 py-3 shadow-sm">
        <div>
          <p className="text-xs uppercase tracking-wide text-brand-700">Piletas Pacífico</p>
          <p className="font-semibold text-navy">{name ?? 'Galería'}</p>
        </div>
        <Link to="/competidor" className="text-sm font-medium text-brand-700">
          Volver
        </Link>
      </header>
      <main className="mx-auto max-w-3xl space-y-4 p-4">
        {error && <Alert>{error}</Alert>}
        {!name && !error && <Spinner />}
        {name && <CompetitionGallery base={`/api/me/competitions/${id}/media`} sharePath={`/competidor/galeria/${id}`} />}
      </main>
    </div>
  );
}
