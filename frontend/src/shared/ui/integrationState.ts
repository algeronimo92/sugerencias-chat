import { AlertTriangle, CheckCircle2, Circle, Loader2 } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'

/** Vocabulario único de estado de una integración: el color nunca viaja solo. */
export type IntegrationState = 'connected' | 'unconfigured' | 'error' | 'syncing'

export const INTEGRATION_STATES: Record<IntegrationState, { label: string; variant: 'success' | 'neutral' | 'danger' | 'info'; icon: LucideIcon; spin?: boolean; tone: string }> = {
  connected: { label: 'Conectado', variant: 'success', icon: CheckCircle2, tone: 'text-success-fg' },
  unconfigured: { label: 'Sin configurar', variant: 'neutral', icon: Circle, tone: 'text-fg-muted' },
  error: { label: 'Con error', variant: 'danger', icon: AlertTriangle, tone: 'text-danger-fg' },
  syncing: { label: 'Sincronizando…', variant: 'info', icon: Loader2, spin: true, tone: 'text-info-fg' },
}

/** Etiqueta corta del estado, para quien la repite fuera de la tarjeta (el índice). */
export function integrationStateLabel(state: IntegrationState): string {
  return INTEGRATION_STATES[state].label
}

