import { useEffect, useMemo, useState } from 'react';
import QRCode from 'qrcode';
import { Button, Card } from '../../../components/ui';

/**
 * Link para cronometristas de una competencia externa. Trae el código incluido: quien lo abre solo escribe su nombre
 * y elige los equipos a cronometrar. Cualquiera con el link puede cronometrar, así que se comparte con quien corresponda.
 */
export function TimekeeperLinkCard({
  code,
  competitionName,
}: {
  code: string;
  competitionName: string;
}) {
  const url = useMemo(
    () => `${window.location.origin}/profesor/ingresar?codigo=${encodeURIComponent(code)}`,
    [code],
  );
  const [qr, setQr] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!code) return;
    QRCode.toDataURL(url, { width: 480, margin: 1, errorCorrectionLevel: 'M' })
      .then(setQr)
      .catch(() => setQr(null));
  }, [url, code]);

  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    } catch {
      setCopied(false);
    }
  }

  const whatsapp = `https://wa.me/?text=${encodeURIComponent(
    `Cronometraje de ${competitionName}: entrá con este link, poné tu nombre y elegí los equipos que vas a cronometrar.\n${url}`,
  )}`;

  return (
    <Card title="Link para cronometristas">
      <div className="flex flex-wrap items-center gap-4">
        {qr && <img src={qr} alt="QR del link de cronometristas" className="h-32 w-32 rounded-lg ring-1 ring-slate-200" />}
        <div className="min-w-0 space-y-2 text-sm">
          <p className="text-slate-600">
            Quien abra este link solo escribe su nombre y apellido, elige uno o más equipos y arranca la carrera a mano. No hace
            falta que lo apruebes. Si alguien no debería tener acceso, podés quitárselo más abajo o generar un código nuevo.
          </p>
          <p className="break-all font-mono text-xs text-slate-500">{code ? url : '…'}</p>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="secondary" onClick={copy} disabled={!code}>
              {copied ? 'Copiado' : 'Copiar link'}
            </Button>
            <a href={whatsapp} target="_blank" rel="noreferrer">
              <Button size="sm" variant="secondary" disabled={!code}>
                Compartir por WhatsApp
              </Button>
            </a>
          </div>
        </div>
      </div>
    </Card>
  );
}
