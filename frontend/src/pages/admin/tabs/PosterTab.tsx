import { useEffect, useMemo, useState } from 'react';
import QRCode from 'qrcode';
import type { Competition } from '@competencias/shared';
import { api, errorMessage } from '../../../api';
import { Alert, Button, Card } from '../../../components/ui';
import { RichEditor } from '../../../components/RichEditor';
import { sanitizePosterHtml } from '../../../lib/sanitize';
import { formatDate, typeLabel } from '../../../format';

export function PosterTab({ competition, onSaved }: { competition: Competition; onSaved: (c: Competition) => void }) {
  const [html, setHtml] = useState(competition.posterHtml ?? '');
  const [qr, setQr] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const registrationUrl = useMemo(() => `${window.location.origin}/inscripcion/${competition.id}`, [competition.id]);

  useEffect(() => {
    QRCode.toDataURL(registrationUrl, { width: 720, margin: 1, errorCorrectionLevel: 'M' })
      .then(setQr)
      .catch(() => setQr(null));
  }, [registrationUrl]);

  async function save() {
    setSaving(true);
    setError(null);
    setMessage(null);
    try {
      const { id: _id, createdAt: _c, updatedAt: _u, ...rest } = competition;
      const data = await api.put<{ competition: Competition }>(`/api/competitions/${competition.id}`, {
        ...rest,
        posterHtml: sanitizePosterHtml(html),
      });
      onSaved(data.competition);
      setMessage('Afiche guardado');
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  function downloadQr() {
    if (!qr) return;
    const link = document.createElement('a');
    link.href = qr;
    link.download = `qr-${competition.name.replace(/\s+/g, '-').toLowerCase()}.png`;
    link.click();
  }

  return (
    <div className="grid gap-6 xl:grid-cols-[1fr_1fr]">
      <div className="no-print space-y-4">
        <Card
          title="Texto libre del afiche"
          actions={
            <Button onClick={save} disabled={saving}>
              {saving ? 'Guardando…' : 'Guardar afiche'}
            </Button>
          }
        >
          <div className="space-y-3">
            {error && <Alert>{error}</Alert>}
            {message && <Alert tone="green">{message}</Alert>}
            <RichEditor value={html} onChange={setHtml} />
          </div>
        </Card>

        <Card title="QR de inscripción">
          <div className="flex flex-wrap items-center gap-4">
            {qr && <img src={qr} alt="QR de inscripción" className="h-40 w-40 rounded-lg ring-1 ring-slate-200" />}
            <div className="space-y-2 text-sm">
              <p className="text-slate-600">Los nadadores escanean este código y completan sus datos desde el celular.</p>
              <p className="break-all font-mono text-xs text-slate-500">{registrationUrl}</p>
              <div className="flex gap-2">
                <Button variant="secondary" size="sm" onClick={downloadQr} disabled={!qr}>
                  Descargar PNG
                </Button>
                <Button variant="secondary" size="sm" onClick={() => navigator.clipboard?.writeText(registrationUrl)}>
                  Copiar enlace
                </Button>
                <Button size="sm" onClick={() => window.print()}>
                  Imprimir afiche
                </Button>
              </div>
            </div>
          </div>
        </Card>
      </div>

      <div>
        <p className="no-print mb-2 text-sm font-medium text-slate-600">Vista previa (A4)</p>
        <div id="poster-print-area" className="poster rounded-xl shadow ring-1 ring-slate-200">
          <header>
            <div className="flex items-center gap-5">
              <img src="/logo.jpg" alt="Piletas Pacífico" className="h-[30mm] w-[30mm] shrink-0 object-contain" />
              <div className="min-w-0">
                <p className="text-[11pt] font-semibold uppercase tracking-widest text-brand-700">Muñiz · Competencia de natación</p>
                <h1 className="mt-1 text-[28pt] font-extrabold leading-tight text-navy">{competition.name}</h1>
                <p className="mt-2 text-[13pt] text-slate-700">
                  {formatDate(competition.date)} · {competition.location}
                </p>
                <p className="text-[11pt] text-brand-700">{typeLabel(competition.type, competition.external)}</p>
              </div>
            </div>
            <div className="brand-band mt-4 h-[3mm] rounded-full" />
          </header>

          {competition.description && <p className="mt-4 text-[12pt] text-slate-800">{competition.description}</p>}

          <div className="poster-body mt-4" dangerouslySetInnerHTML={{ __html: sanitizePosterHtml(html) }} />

          <footer className="mt-8 flex items-center gap-6 border-t-2 border-brand-700 pt-4">
            {qr && <img src={qr} alt="QR" className="h-44 w-44" />}
            <div>
              <p className="text-[16pt] font-bold text-navy">Escaneá para inscribirte</p>
              <p className="text-[11pt] text-slate-700">Inscripción hasta el {formatDate(competition.registrationDeadline)}</p>
              <p className="mt-2 break-all text-[9pt] text-slate-500">{registrationUrl}</p>
            </div>
          </footer>
        </div>
      </div>
    </div>
  );
}
