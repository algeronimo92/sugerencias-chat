export type AppointmentStatus = 'created' | 'duplicate' | 'created_with_errors' | 'error'

export const APPOINTMENT_STATUS_LABELS: Record<AppointmentStatus, string> = {
  created: 'Creada',
  duplicate: 'Duplicada',
  created_with_errors: 'Creada con errores',
  error: 'Error',
}

export const APPOINTMENT_STATUS_COLORS: Record<AppointmentStatus, string> = {
  created: 'bg-success-soft text-success-fg',
  duplicate: 'bg-subtle text-fg dark:bg-surface-raised',
  created_with_errors: 'bg-warning-soft text-warning-fg',
  error: 'bg-danger-soft text-danger-fg',
}
