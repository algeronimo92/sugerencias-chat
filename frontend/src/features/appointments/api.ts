import client from "../../shared/http/client";
import type { ApiResponse } from '../../shared/http/contract'
import type { AppointmentDetail, AppointmentListItem, AppointmentResult, CalendarEventTemplate, CreateAppointmentInput, NoticeAudience, NoticeRetryResult, NoticeSender, NoticeSenderSignup, NoticeSettings, NoticeUpdate, ReminderHistoryPage, ReminderRetryResult, ReminderSettings, ReminderStatusFilter, ReminderUpdate, ErpAppointmentsConfig, ErpAppointmentsConfigUpdate, ErpAppointmentsTestResult } from './types';

export async function fetchAppointments(): Promise<AppointmentListItem[]> {
  return (await client.get<ApiResponse<'/api/appointments', 'get'>>('/api/appointments')).data
}

export async function createAppointment(input: CreateAppointmentInput): Promise<AppointmentResult> {
  return (await client.post<ApiResponse<'/api/appointments', 'post'>>('/api/appointments', {
      nombre_completo: input.nombreCompleto,
      dni: input.dni,
      telefono: input.telefono,
      tratamiento: input.tratamiento,
      detalle: input.detalle,
      fecha: input.fecha,
      hora: input.hora,
      vendedor: input.vendedor,
      adelanto: input.adelanto,
      duration_minutes: input.durationMinutes,
      custom_fields: input.customFields,
      comprobante: input.comprobante && {
        content_type: input.comprobante.contentType,
        data_base64: input.comprobante.dataBase64,
        filename: input.comprobante.filename,
      },
      test_mode: input.testMode,
      package_id: input.packageId ?? null,
      payment_method: input.paymentMethod ?? null,
      lead_id: input.leadId ?? null,
      lead_updates: input.leadUpdates ?? null,
      client_request_id: input.clientRequestId ?? null,
    })).data
}

export async function fetchAppointment(appointmentId: number): Promise<AppointmentDetail> {
  return (
    await client.get<ApiResponse<'/api/appointments/{appointment_id}', 'get'>>(`/api/appointments/${appointmentId}`)
  ).data
}

export async function confirmAppointmentCalendarChange(appointmentId: number, tratamiento: string): Promise<AppointmentDetail> {
  return (
    await client.post<ApiResponse<'/api/appointments/{appointment_id}/calendar-change/confirm', 'post'>>(
      `/api/appointments/${appointmentId}/calendar-change/confirm`, { tratamiento },
    )
  ).data
}

export async function syncAppointmentCalendar(appointmentId: number): Promise<AppointmentListItem> {
  return (
      await client.post<ApiResponse<'/api/appointments/{appointment_id}/sync-calendar', 'post'>>(`/api/appointments/${appointmentId}/sync-calendar`)
    ).data
}

export async function retryAppointmentNotices(appointmentId: number): Promise<NoticeRetryResult> {
  return (
    await client.post<ApiResponse<'/api/appointments/{appointment_id}/notices/retry', 'post'>>(
      `/api/appointments/${appointmentId}/notices/retry`,
    )
  ).data
}

export async function syncAppointmentErp(appointmentId: number): Promise<AppointmentListItem> {
  return (
    await client.post<ApiResponse<'/api/appointments/{appointment_id}/sync-erp', 'post'>>(`/api/appointments/${appointmentId}/sync-erp`)
  ).data
}

export async function fetchErpAppointmentsConfig(): Promise<ErpAppointmentsConfig> {
  return (await client.get<ApiResponse<'/api/appointments/erp-sync', 'get'>>('/api/appointments/erp-sync')).data
}

export async function saveErpAppointmentsConfig(values: ErpAppointmentsConfigUpdate): Promise<ErpAppointmentsConfig> {
  return (await client.put<ApiResponse<'/api/appointments/erp-sync', 'put'>>('/api/appointments/erp-sync', values)).data
}

export async function testErpAppointments(values: { url: string; token: string }): Promise<ErpAppointmentsTestResult> {
  return (
    await client.post<ApiResponse<'/api/appointments/erp-sync/test', 'post'>>('/api/appointments/erp-sync/test', {
      url: values.url || null,
      token: values.token || null,
    })
  ).data
}

export async function dismissAppointment(appointmentId: number, reason: string): Promise<AppointmentListItem> {
  return (
    await client.post<ApiResponse<'/api/appointments/{appointment_id}/dismiss', 'post'>>(
      `/api/appointments/${appointmentId}/dismiss`, { reason: reason.trim() || null },
    )
  ).data
}

export async function restoreAppointment(appointmentId: number): Promise<AppointmentListItem> {
  return (
    await client.post<ApiResponse<'/api/appointments/{appointment_id}/restore', 'post'>>(
      `/api/appointments/${appointmentId}/restore`,
    )
  ).data
}

export async function fetchCalendarEventTemplate(): Promise<CalendarEventTemplate> {
  return (await client.get<ApiResponse<'/api/appointments/calendar-template', 'get'>>('/api/appointments/calendar-template')).data
}

export async function saveCalendarEventTemplate(values: { title: string; description: string }): Promise<CalendarEventTemplate> {
  return (
    await client.put<ApiResponse<'/api/appointments/calendar-template', 'put'>>('/api/appointments/calendar-template', {
      title_template: values.title,
      description_template: values.description,
    })
  ).data
}

/** Moneda del negocio (código ISO, p. ej. PEN), que vive en su perfil. El
 *  formulario la usa para mostrar el símbolo junto al adelanto. */
export async function fetchBusinessCurrency(): Promise<string | null> {
  return (await client.get<ApiResponse<'/api/ai/profile', 'get'>>('/api/ai/profile')).data.currency ?? null
}

export async function fetchNotice(audience: NoticeAudience): Promise<NoticeSettings> {
  return (
    await client.get<ApiResponse<'/api/appointments/notices/{audience}', 'get'>>(`/api/appointments/notices/${audience}`)
  ).data
}

export async function saveNotice(audience: NoticeAudience, values: NoticeUpdate): Promise<NoticeSettings> {
  return (
    await client.put<ApiResponse<'/api/appointments/notices/{audience}', 'put'>>(`/api/appointments/notices/${audience}`, values)
  ).data
}

export async function fetchNoticeSender(): Promise<NoticeSender> {
  return (await client.get<ApiResponse<'/api/appointments/notice-sender', 'get'>>('/api/appointments/notice-sender')).data
}

export async function saveNoticeSender(phoneNumberId: string | null): Promise<NoticeSender> {
  return (
    await client.put<ApiResponse<'/api/appointments/notice-sender', 'put'>>('/api/appointments/notice-sender', {
      phone_number_id: phoneNumberId,
    })
  ).data
}

export async function linkNoticeSender(payload: NoticeSenderSignup): Promise<NoticeSender> {
  return (
    await client.post<ApiResponse<'/api/appointments/notice-sender/embedded-signup', 'post'>>(
      '/api/appointments/notice-sender/embedded-signup', payload,
    )
  ).data
}

export async function copyNoticeTemplates(): Promise<NoticeSender> {
  return (
    await client.post<ApiResponse<'/api/appointments/notice-sender/templates', 'post'>>(
      '/api/appointments/notice-sender/templates',
    )
  ).data
}

export async function fetchReminders(): Promise<ReminderSettings> {
  return (await client.get<ApiResponse<'/api/appointments/reminders', 'get'>>('/api/appointments/reminders')).data
}

export async function fetchReminderHistory(
  page: number, pageSize: number, status: ReminderStatusFilter = null,
): Promise<ReminderHistoryPage> {
  return (
    await client.get<ApiResponse<'/api/appointments/reminders/history', 'get'>>(
      '/api/appointments/reminders/history', { params: { page, page_size: pageSize, ...(status ? { status } : {}) } },
    )
  ).data
}

export async function retryReminder(reminderId: number): Promise<ReminderRetryResult> {
  return (
    await client.post<ApiResponse<'/api/appointments/reminders/{reminder_id}/retry', 'post'>>(
      `/api/appointments/reminders/${reminderId}/retry`,
    )
  ).data
}

export async function saveReminders(values: ReminderUpdate): Promise<ReminderSettings> {
  return (
    await client.put<ApiResponse<'/api/appointments/reminders', 'put'>>('/api/appointments/reminders', values)
  ).data
}
