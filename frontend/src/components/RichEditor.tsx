import { useEffect, useRef, useState } from 'react';
import { Button, Textarea } from './ui';
import { sanitizePosterHtml } from '../lib/sanitize';

interface RichEditorProps {
  value: string;
  onChange: (html: string) => void;
}

/**
 * Editor de texto enriquecido (contentEditable) con barra de formato.
 * Alterna con edición directa de HTML para casos avanzados.
 */
export function RichEditor({ value, onChange }: RichEditorProps) {
  const ref = useRef<HTMLDivElement>(null);
  const [htmlMode, setHtmlMode] = useState(false);

  // Carga el contenido inicial al entrar al editor (y al volver desde el modo HTML).
  useEffect(() => {
    if (!htmlMode && ref.current) {
      ref.current.innerHTML = sanitizePosterHtml(value);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [htmlMode]);

  function exec(command: string, arg?: string) {
    ref.current?.focus();
    document.execCommand(command, false, arg);
    if (ref.current) onChange(ref.current.innerHTML);
  }

  function addLink() {
    const url = window.prompt('Dirección del enlace (https://...)');
    if (url) exec('createLink', url);
  }

  const tools: { label: string; title: string; action: () => void }[] = [
    { label: 'N', title: 'Negrita', action: () => exec('bold') },
    { label: 'K', title: 'Cursiva', action: () => exec('italic') },
    { label: 'S', title: 'Subrayado', action: () => exec('underline') },
    { label: 'H2', title: 'Título grande', action: () => exec('formatBlock', 'h2') },
    { label: 'H3', title: 'Subtítulo', action: () => exec('formatBlock', 'h3') },
    { label: 'Texto', title: 'Párrafo normal', action: () => exec('formatBlock', 'p') },
    { label: '• Lista', title: 'Lista con viñetas', action: () => exec('insertUnorderedList') },
    { label: '1. Lista', title: 'Lista numerada', action: () => exec('insertOrderedList') },
    { label: 'Centrar', title: 'Centrar', action: () => exec('justifyCenter') },
    { label: 'Izquierda', title: 'Alinear a la izquierda', action: () => exec('justifyLeft') },
    { label: 'Enlace', title: 'Insertar enlace', action: addLink },
    { label: 'Quitar formato', title: 'Quitar formato', action: () => exec('removeFormat') },
  ];

  return (
    <div className="space-y-2">
      <div className="no-print flex flex-wrap items-center gap-1 rounded-lg bg-slate-100 p-1">
        {!htmlMode &&
          tools.map((tool) => (
            <button
              key={tool.title}
              type="button"
              title={tool.title}
              onMouseDown={(e) => e.preventDefault()}
              onClick={tool.action}
              className="rounded-md bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 shadow-sm ring-1 ring-slate-200 hover:bg-slate-50"
            >
              {tool.label}
            </button>
          ))}
        {!htmlMode && (
          <label className="ml-1 flex items-center gap-1 text-xs text-slate-600" title="Color del texto">
            Color
            <input type="color" defaultValue="#0369a1" onChange={(e) => exec('foreColor', e.target.value)} className="h-7 w-9 cursor-pointer rounded" />
          </label>
        )}
        <Button type="button" size="sm" variant="ghost" className="ml-auto" onClick={() => setHtmlMode((m) => !m)}>
          {htmlMode ? 'Volver al editor visual' : 'Editar HTML'}
        </Button>
      </div>

      {htmlMode ? (
        <Textarea rows={14} className="font-mono text-xs" value={value} onChange={(e) => onChange(e.target.value)} />
      ) : (
        <div
          ref={ref}
          contentEditable
          suppressContentEditableWarning
          onInput={(e) => onChange((e.target as HTMLDivElement).innerHTML)}
          className="rich-editor rounded-lg border border-slate-300 bg-white p-4 text-sm leading-relaxed focus:outline-none focus:ring-2 focus:ring-brand-200"
        />
      )}
      <p className="no-print text-xs text-slate-500">
        Contenido libre: costos, horarios de ablande, requisitos, premios. Se muestra en el afiche imprimible.
      </p>
    </div>
  );
}
