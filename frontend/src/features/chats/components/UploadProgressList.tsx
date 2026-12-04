export interface UploadInProgress {
  id: string
  name: string
  /** De 0 a 1. En 0 todavía espera su turno en la cola del chat. */
  fraction: number
}

function statusLabel(fraction: number): string {
  if (fraction <= 0) return 'En espera'
  // Subido entero pero sin respuesta: el servidor lo está guardando (y un
  // video, recomprimiendo), que puede tardar más que la subida.
  if (fraction >= 1) return 'Procesando…'
  return `${Math.round(fraction * 100)} %`
}

/** Los adjuntos que están viajando, con su avance. Antes un video pesado
 * dejaba la burbuja con el reloj sin ninguna señal de si avanzaba. */
export function UploadProgressList({ uploads }: { uploads: UploadInProgress[] }) {
  if (!uploads.length) return null
  return (
    <ul aria-label="Archivos subiendo" className="mb-2 space-y-1.5">
      {uploads.map(upload => (
        <li key={upload.id} className="text-xs text-wa-muted dark:text-wa-muted-dark">
          <div className="flex items-center gap-2">
            <span className="min-w-0 flex-1 truncate">{upload.name}</span>
            <span className="shrink-0 tabular-nums">{statusLabel(upload.fraction)}</span>
          </div>
          <div
            className="mt-1 h-1 overflow-hidden rounded-full bg-wa-field dark:bg-wa-field-dark"
            role="progressbar"
            aria-label={`Subiendo ${upload.name}`}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(upload.fraction * 100)}
          >
            <div className="h-full rounded-full bg-wa-primary transition-[width]" style={{ width: `${upload.fraction * 100}%` }} />
          </div>
        </li>
      ))}
    </ul>
  )
}
