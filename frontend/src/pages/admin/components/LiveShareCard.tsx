import { useEffect, useMemo, useState } from 'react';
import QRCode from 'qrcode';
import { Button, Card } from '../../../components/ui';

/** Link y QR para que amigos y familiares sigan la competencia en vivo desde el celular, sin cuenta. */
export function LiveShareCard({ competitionId, competitionName }: { competitionId: string; competitionName: string }) {
  const url = useMemo(() => `${window.location.origin}/en-vivo/${competitionId}`, [competitionId]);
  const [qr, setQr] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    QRCode.toDataURL(url, { width: 480, margin: 1, errorCorrectionLevel: 'M' })
      .then(setQr)
      .catch(() => setQr(null));
  }, [url]);

  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    } catch {
      setCopied(false);
    }
  }

  function downloadQr() {
    if (!qr) return;
    const link = document.createElement('a');
    link.href = qr;
    link.download = `qr-en-vivo-${competitionName.replace(/\s+/g, '-').toLowerCase()}.png`;
    link.click();
  }

  return (
    <Card title="Seguimiento en vivo para el público">
      <div className="flex flex-wrap items-center gap-4">
        {qr && <img src={qr} alt="QR de seguimiento en vivo" className="h-32 w-32 rounded-lg ring-1 ring-slate-200" />}
        <div className="min-w-0 space-y-2 text-sm">
          <p className="text-slate-600">
            Amigos y familiares abren este link desde el celular (sin cuenta) y ven la serie, los carriles, los metros, el
            ranking parcial y el tiempo de cada pasada con el nombre del nadador.
          </p>
          <p className="break-all font-mono text-xs text-slate-500">{url}</p>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="secondary" onClick={copy}>
              {copied ? 'Copiado' : 'Copiar link'}
            </Button>
            <Button size="sm" variant="secondary" onClick={downloadQr} disabled={!qr}>
              Descargar QR
            </Button>
          </div>
        </div>
      </div>
    </Card>
  );
}
