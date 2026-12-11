import type { ApiSchemas, Delivered } from '../../shared/http/contract'
import type { AppointmentStatus } from "./constants";
import type { LeadUpdatesInput } from './domain/leadPrefill'

export interface AppointmentAttachmentInput {
  contentType: string
  dataBase64: string
  filename: string
}

export interface CreateAppointmentInput {
  nombreCompleto: string
  dni: string
  telefono: string
  tratamiento: string
  detalle: string
  fecha: string
  hora: string
  vendedor: string
  adelanto: number
  durationMinutes: number
  customFields: Record<string, unknown>
  comprobante: AppointmentAttachmentInput | null
  testMode: boolean
  /** Con el envío de citas al ERP activo: el paquete del catálogo que se
   *  vendió y con qué se pagó el adelanto. */
  packageId?: number | null
  paymentMethod?: PaymentMethod | null
  /** Agendada desde la ficha del lead: va atada a él sin buscar por teléfono. */
  leadId?: string | null
  /** Lo que el vendedor corrigió y pidió llevar también al lead. */
  leadUpdates?: LeadUpdatesInput | null
  /** El mismo en cada reintento de guardar esta cita: si la anterior ya se
   *  guardó, el backend la devuelve en vez de crear otra. */
  clientRequestId?: string | null
}

/** Con qué se pagó el adelanto, en los términos del ERP que registra el pago. */
export type PaymentMethod = NonNullable<ApiSchemas['AppointmentCreate']['payment_method']>

/** Envío de las citas al ERP del negocio: si está activo y, para el admin,
 *  la conexión cargada. */
export type ErpAppointmentsConfig = Delivered<ApiSchemas['ErpAppointmentsConfig']>
export type ErpAppointmentsConfigUpdate = ApiSchemas['ErpAppointmentsConfigUpdate']
export type ErpAppointmentsTestResult = Delivered<ApiSchemas['ErpAppointmentsTestResult']>
export type SyncStatus = 'not_configured' | 'pending' | 'synced' | 'error' | 'skipped'

/** Resultado de registrar una cita. */
export type AppointmentResult = Delivered<ApiSchemas['AppointmentCreated']>

/** Plantilla del título y la descripción del evento de Google Calendar. */
export type CalendarEventTemplate = Delivered<ApiSchemas['CalendarEventTemplate']>
export type CalendarEventField = Delivered<ApiSchemas['CalendarEventField']>

/** Aviso de cita por WhatsApp: la plantilla oficial y el campo de cada variable. */
export type NoticeAudience = 'client' | 'staff'
export type NoticeSettings = Delivered<ApiSchemas['NoticeSettings']>
export type NoticeUpdate = ApiSchemas['NoticeSettingsUpdate']
export type NoticeSender = Delivered<ApiSchemas['NoticeSender']>
export type NoticeSenderSignup = ApiSchemas['NoticeSenderSignup']

/** Recordatorios de cita leídos de Google Calendar: cada uno con su
 *  anticipación, su plantilla y el contenido de cada variable. */
export type ReminderSettings = Delivered<ApiSchemas['ReminderSettings']>
export type ReminderUpdate = ApiSchemas['ReminderSettingsUpdate']
export type ReminderLogItem = Delivered<ApiSchemas['ReminderLogItem']>
export type ReminderHistoryPage = Delivered<ApiSchemas['ReminderHistoryPage']>
export type ReminderRetryResult = ApiSchemas['ReminderRetryResult']
/** null: todos. Por ahora el historial solo se filtra por los fallidos. */
export type ReminderStatusFilter = 'failed' | null
export type ReminderHours = ApiSchemas['ReminderHoursItem']

/** Una cita con el cambio del calendario por confirmar, si lo hay. */
export type AppointmentDetail = Delivered<ApiSchemas['AppointmentItem']>
export type AppointmentCalendarChange = NonNullable<AppointmentDetail['calendar_change']>

export interface AppointmentListItem {
  id: number
  created_by_user_id: number
  created_by_name: string
  /** Lead al que quedó vinculada la cita, resuelto por teléfono al registrarla.
   *  null cuando ese número no identificó a un único lead. */
  lead_id: string | null
  /** Vendedor asignado a ese lead, si el lead está vinculado y tiene dueño. */
  lead_owner_name: string | null
  nombre_completo: string
  dni: string
  telefono: string
  tratamiento: string
  detalle: string
  fecha: string
  hora: string
  vendedor: string
  adelanto: number
  duration_minutes: number
  custom_fields: Record<string, unknown>
  comprobante_filename: string | null
  /** El archivo guardado del comprobante. Las citas anteriores al 2026-12-03
   *  solo tienen el nombre: el archivo no se guardaba. */
  comprobante_url?: string | null
  test_mode: boolean
  status: AppointmentStatus
  message: string | null
  event_link: string | null
  calendar_event_id: string | null
  calendar_sync_status: SyncStatus
  calendar_sync_error: string | null
  /** Su evento se borró de Google Calendar: no tendrá recordatorios hasta
   *  que se vuelva a sincronizar o se desestime. */
  calendar_event_missing_at?: string | null
  /** Envío al ERP del negocio; `erp_link` abre la cita en su agenda. */
  package_name?: string | null
  payment_method?: PaymentMethod | null
  erp_appointment_id?: string | null
  erp_link?: string | null
  erp_sync_status?: SyncStatus
  erp_sync_error?: string | null
  created_at: string
  /** Desestimada por un admin (una prueba hecha en modo real, por ejemplo):
   *  no cuenta en el panel ni en las exportaciones de ventas. */
  dismissed_at?: string | null
  dismissed_by_name?: string | null
  dismissed_reason?: string | null
  /** Avisos de WhatsApp de la cita (al cliente y a cada miembro del equipo). */
  notices?: AppointmentNotice[]
}

export type AppointmentNotice = Delivered<ApiSchemas['AppointmentNoticeItem']>
export type NoticeRetryResult = ApiSchemas['NoticeRetryResult']
