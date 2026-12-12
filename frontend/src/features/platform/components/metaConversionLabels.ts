import { AlertCircle, CheckCircle2, Clock, MinusCircle } from 'lucide-react'
import type { MetaConversionItem } from '../types'

// Los tres eventos que la política de datos enumera.
export const EVENT_LABELS: Record<string, string> = {
  LeadSubmitted: 'Lead registrado (desde un anuncio)',
  QualifiedLead: 'Lead calificado (primera imagen o video, o primera cita)',
  Purchase: 'Compra (adelanto de la cita)',
}

export const STATUS_LABELS: Record<MetaConversionItem['status'], string> = {
  sent: 'Enviado a Meta',
  pending: 'En cola',
  skipped: 'Omitido',
  failed: 'No se pudo enviar',
}

export const STATUS_ICONS: Record<MetaConversionItem['status'], { Icon: typeof Clock; className: string }> = {
  sent: { Icon: CheckCircle2, className: 'text-accent-strong dark:text-accent' },
  failed: { Icon: AlertCircle, className: 'text-danger-fg' },
  skipped: { Icon: MinusCircle, className: 'text-warning-fg' },
  pending: { Icon: Clock, className: 'text-fg-muted ' },
}

export function eventLabel(name: string) {
  return EVENT_LABELS[name] ?? name
}
