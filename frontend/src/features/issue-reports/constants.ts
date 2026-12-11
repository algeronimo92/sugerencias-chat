import type { IssueReportPriority, IssueReportStatus } from './types'

export const ISSUE_STATUS_LABELS: Record<IssueReportStatus, string> = {
  new: 'Nuevo',
  in_review: 'En revisión',
  needs_info: 'Necesita información',
  resolved: 'Resuelto',
}

export const ISSUE_STATUS_COLORS: Record<IssueReportStatus, string> = {
  new: 'bg-warning-soft text-warning-fg',
  in_review: 'bg-info-soft text-info-fg',
  needs_info: 'bg-violet-100 text-violet-800 dark:bg-violet-950/50 dark:text-violet-300',
  resolved: 'bg-success-soft text-success-fg',
}

export const ISSUE_PRIORITY_LABELS: Record<IssueReportPriority, string> = {
  low: 'Baja',
  normal: 'Normal',
  high: 'Alta',
  critical: 'Crítica',
}

export const ISSUE_PRIORITY_COLORS: Record<IssueReportPriority, string> = {
  low: 'bg-subtle text-fg dark:bg-surface-raised',
  normal: 'bg-info-soft text-info-fg',
  high: 'bg-warning-soft text-warning-fg',
  critical: 'bg-danger-soft text-danger-fg',
}
