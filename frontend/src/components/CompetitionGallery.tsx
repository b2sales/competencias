import { useCallback, useEffect, useRef, useState } from 'react';
import { MEDIA_IMAGE_TYPES, MEDIA_MAX_FILES, MEDIA_VIDEO_TYPES, mediaKindOf, mediaUploadError } from '@competencias/shared';
import { api, errorMessage } from '../api';
import { Alert, Button, Card, Spinner } from './ui';

export interface GalleryItem {
  mediaId: string;
  fileName: string;
  contentType: string;
  kind: 'image' | 'video' | null;
  sizeBytes: number;
  uploaderName: string;
  createdAt: string;
  mine: boolean;
  canDelete: boolean;
  viewUrl: string;
  downloadUrl: string;
}

const ACCEPT = [...MEDIA_IMAGE_TYPES, ...MEDIA_VIDEO_TYPES, '.jpg', '.jpeg', '.png', '.webp', '.heic', '.mp4', '.mov'].join(',');

function contentTypeOf(file: File): string {
  if (file.type) return file.type;
  const ext = file.name.split('.').pop()?.toLowerCase();
  if (ext === 'jpg' || ext === 'jpeg') return 'image/jpeg';
  if (ext === 'png') return 'image/png';
  if (ext === 'webp') return 'image/webp';
  if (ext === 'heic') return 'image/heic';
  if (ext === 'mp4') return 'video/mp4';
  if (ext === 'mov') return 'video/quicktime';
  return file.type;
}

function putWithProgress(url: string, file: File, contentType: string, onProgress: (pct: number) => void): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', url);
    xhr.setRequestHeader('Content-Type', contentType);
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable) onProgress(Math.round((event.loaded / event.total) * 100));
    };
    xhr.onload = () => (xhr.status >= 200 && xhr.status < 300 ? resolve() : reject(new Error('No se pudo subir el archivo')));
    xhr.onerror = () => reject(new Error('No se pudo subir el archivo'));
    xhr.send(file);
  });
}

/** Galería de una competencia: subir, ver, descargar y compartir (hace falta iniciar sesión). */
export function CompetitionGallery({ base, sharePath }: { base: string; sharePath: string }) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [items, setItems] = useState<GalleryItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [open, setOpen] = useState<GalleryItem | null>(null);

  const load = useCallback(async () => {
    try {
      const data = await api.get<{ media: GalleryItem[] }>(base);
      setItems(data.media);
      setError(null);
    } catch (err) {
      setError(errorMessage(err));
    }
  }, [base]);

  useEffect(() => {
    setItems(null);
    void load();
  }, [load]);

  async function uploadFiles(files: FileList | null) {
    if (!files || files.length === 0) return;
    setError(null);
    const current = items?.length ?? 0;
    for (let i = 0; i < files.length; i++) {
      const file = files[i];
      const contentType = contentTypeOf(file);
      const rule = mediaUploadError(contentType, file.size, current + i);
      if (rule) {
        setError(`${file.name}: ${rule}`);
        continue;
      }
      setBusy(file.name);
      setProgress(0);
      try {
        const started = await api.post<{ mediaId: string; uploadUrl: string }>(base, {
          fileName: file.name,
          contentType,
          sizeBytes: file.size,
        });
        await putWithProgress(started.uploadUrl, file, contentType, setProgress);
        await api.post(`${base}/${started.mediaId}/complete`);
      } catch (err) {
        setError(`${file.name}: ${errorMessage(err)}`);
        break;
      }
    }
    setBusy(null);
    setProgress(null);
    if (inputRef.current) inputRef.current.value = '';
    await load();
  }

  async function remove(item: GalleryItem) {
    if (!window.confirm(`¿Borrar ${item.fileName}?`)) return;
    try {
      await api.del(`${base}/${item.mediaId}`);
      setOpen(null);
      await load();
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  async function share(item?: GalleryItem) {
    const galleryUrl = `${window.location.origin}${sharePath}`;
    const text = `Fotos y videos de la competencia: ${galleryUrl}`;
    try {
      if (item && navigator.canShare) {
        const blob = await fetch(item.viewUrl).then((r) => r.blob());
        const file = new File([blob], item.fileName, { type: item.contentType });
        if (navigator.canShare({ files: [file] })) {
          await navigator.share({ files: [file], title: item.fileName, text: galleryUrl });
          return;
        }
      }
      if (navigator.share && !item) {
        await navigator.share({ title: 'Galería de la competencia', text, url: galleryUrl });
        return;
      }
    } catch (err) {
      if ((err as { name?: string }).name === 'AbortError') return;
    }
    window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, '_blank', 'noopener,noreferrer');
  }

  if (error && !items) return <Alert>{error}</Alert>;
  if (!items) return <Spinner />;

  return (
    <div className="space-y-4">
      {error && <Alert>{error}</Alert>}
      <Card
        title="Galería"
        actions={
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="secondary" onClick={() => void share()}>
              Compartir por WhatsApp
            </Button>
            <Button size="sm" onClick={() => inputRef.current?.click()} disabled={Boolean(busy) || items.length >= MEDIA_MAX_FILES}>
              Subir fotos o videos
            </Button>
            <input
              ref={inputRef}
              type="file"
              accept={ACCEPT}
              multiple
              className="hidden"
              onChange={(e) => void uploadFiles(e.target.files)}
            />
          </div>
        }
      >
        <p className="text-sm text-slate-500">
          Hasta {MEDIA_MAX_FILES} archivos. Fotos de hasta 20 MB y videos de hasta 200 MB. Quien abre el link tiene que iniciar sesión.
        </p>
        {busy && (
          <p className="mt-2 text-sm text-slate-600">
            Subiendo {busy}
            {progress !== null ? ` · ${progress}%` : ''}
          </p>
        )}
        {items.length === 0 ? (
          <p className="mt-3 text-sm text-slate-500">Todavía no hay fotos ni videos de esta competencia.</p>
        ) : (
          <ul className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3">
            {items.map((item) => (
              <li key={item.mediaId} className="overflow-hidden rounded-xl bg-slate-50 ring-1 ring-slate-200">
                <button type="button" className="block w-full" onClick={() => setOpen(item)}>
                  {item.kind === 'video' || mediaKindOf(item.contentType) === 'video' ? (
                    <video src={item.viewUrl} className="h-32 w-full object-cover" muted playsInline />
                  ) : item.contentType === 'image/heic' ? (
                    <div className="flex h-32 items-center justify-center text-xs text-slate-500">Foto HEIC</div>
                  ) : (
                    <img src={item.viewUrl} alt={item.fileName} className="h-32 w-full object-cover" />
                  )}
                </button>
                <div className="space-y-1 p-2">
                  <p className="truncate text-xs font-medium text-slate-800">{item.fileName}</p>
                  <p className="truncate text-[11px] text-slate-500">{item.uploaderName}</p>
                  <div className="flex flex-wrap gap-1">
                    <a href={item.downloadUrl} className="text-xs font-medium text-brand-700">
                      Descargar
                    </a>
                    <button type="button" className="text-xs font-medium text-brand-700" onClick={() => void share(item)}>
                      Compartir
                    </button>
                    {item.canDelete && (
                      <button type="button" className="text-xs font-medium text-rose-700" onClick={() => void remove(item)}>
                        Borrar
                      </button>
                    )}
                  </div>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>

      {open && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4" onClick={() => setOpen(null)}>
          <div className="max-h-full w-full max-w-3xl overflow-auto rounded-xl bg-white p-3" onClick={(e) => e.stopPropagation()}>
            {open.kind === 'video' ? (
              <video src={open.viewUrl} controls className="max-h-[70vh] w-full" />
            ) : open.contentType === 'image/heic' ? (
              <p className="p-6 text-sm text-slate-600">Este formato no se ve en el navegador. Descargalo para abrirlo.</p>
            ) : (
              <img src={open.viewUrl} alt={open.fileName} className="max-h-[70vh] w-full object-contain" />
            )}
            <div className="mt-3 flex flex-wrap gap-2">
              <a href={open.downloadUrl}>
                <Button size="sm" variant="secondary">
                  Descargar
                </Button>
              </a>
              <Button size="sm" variant="secondary" onClick={() => void share(open)}>
                Compartir
              </Button>
              {open.canDelete && (
                <Button size="sm" variant="danger" onClick={() => void remove(open)}>
                  Borrar
                </Button>
              )}
              <Button size="sm" variant="ghost" onClick={() => setOpen(null)}>
                Cerrar
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
