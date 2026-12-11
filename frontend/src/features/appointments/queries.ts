import { keepPreviousData, useMutation, useQuery } from '@tanstack/react-query'
import { queryClient } from '../../shared/queryClient'
import { confirmAppointmentCalendarChange, copyNoticeTemplates, fetchAppointment, dismissAppointment, fetchAppointments, createAppointment, restoreAppointment, retryAppointmentNotices, fetchCalendarEventTemplate, fetchNotice, fetchNoticeSender, fetchReminderHistory, fetchReminders, linkNoticeSender, retryReminder, saveCalendarEventTemplate, saveNotice, saveNoticeSender, saveReminders, syncAppointmentCalendar, fetchErpAppointmentsConfig, saveErpAppointmentsConfig, syncAppointmentErp, testErpAppointments } from './api'
import { appointmentKeys } from './keys'
import type { NoticeAudience, NoticeUpdate, ReminderStatusFilter, ReminderUpdate } from './types'
import { leadKeys } from '../leads/public/keys'

export type { AppointmentAttachmentInput } from './types'

export type { CreateAppointmentInput } from './types'

export type { AppointmentResult } from './types'

export type { AppointmentListItem } from './types'

export type { AppointmentDetail } from './types'

export function useAppointments() {
  return useQuery({
    queryKey: appointmentKeys.all,
    queryFn: fetchAppointments,
  })
}

export function useCreateAppointment() {
  return useMutation({
    mutationFn: createAppointment,
    // También se invalida en error: el backend registra el intento en el
    // historial aunque n8n lo haya rechazado, para poder revisar fallos.
    onSettled: () => queryClient.invalidateQueries({ queryKey: appointmentKeys.all }),
    // Agendada desde la ficha: el lead cambió (próxima cita, etapa, actividad
    // y lo que el vendedor corrigió). El tiempo real también avisa, pero el
    // que agendó no debería esperar a ese aviso para ver su propio cambio.
    onSuccess: (_result, input) => {
      if (!input.leadId) return
      void queryClient.invalidateQueries({ queryKey: leadKeys.detail(input.leadId) })
      void queryClient.invalidateQueries({ queryKey: leadKeys.activity(input.leadId) })
      void queryClient.invalidateQueries({ queryKey: leadKeys.customFieldValues(input.leadId) })
      void queryClient.invalidateQueries({ queryKey: leadKeys.lists })
    },
  })
}

export function useAppointment(appointmentId: number) {
  return useQuery({
    queryKey: appointmentKeys.detail(appointmentId),
    queryFn: () => fetchAppointment(appointmentId),
    enabled: Number.isFinite(appointmentId) && appointmentId > 0,
  })
}

export function useConfirmAppointmentCalendarChange() {
  return useMutation({
    mutationFn: ({ id, tratamiento }: { id: number; tratamiento: string }) => confirmAppointmentCalendarChange(id, tratamiento),
    onSettled: () => queryClient.invalidateQueries({ queryKey: appointmentKeys.all }),
  })
}

export function useSyncAppointmentCalendar() {
  return useMutation({
    mutationFn: syncAppointmentCalendar,
    onSettled: () => queryClient.invalidateQueries({ queryKey: appointmentKeys.all }),
  })
}

export function useRetryAppointmentNotices() {
  return useMutation({
    mutationFn: retryAppointmentNotices,
    onSettled: () => queryClient.invalidateQueries({ queryKey: appointmentKeys.all }),
  })
}

export function useSyncAppointmentErp() {
  return useMutation({
    mutationFn: syncAppointmentErp,
    onSettled: () => queryClient.invalidateQueries({ queryKey: appointmentKeys.all }),
  })
}

/** Si las citas se envían al ERP. Cambia casi nunca y el formulario lo
 *  consulta cada vez que se abre: se da por bueno unos minutos. */
export function useErpAppointmentsConfig() {
  return useQuery({
    queryKey: appointmentKeys.erpConfig,
    queryFn: fetchErpAppointmentsConfig,
    staleTime: 5 * 60 * 1000,
  })
}

export function useSaveErpAppointmentsConfig() {
  return useMutation({
    mutationFn: saveErpAppointmentsConfig,
    onSuccess: (config) => queryClient.setQueryData(appointmentKeys.erpConfig, config),
  })
}

export function useTestErpAppointments() {
  return useMutation({ mutationFn: testErpAppointments })
}

export function useDismissAppointment() {
  return useMutation({
    mutationFn: ({ id, reason }: { id: number; reason: string }) => dismissAppointment(id, reason),
    onSettled: () => queryClient.invalidateQueries({ queryKey: appointmentKeys.all }),
  })
}

export function useRestoreAppointment() {
  return useMutation({
    mutationFn: restoreAppointment,
    onSettled: () => queryClient.invalidateQueries({ queryKey: appointmentKeys.all }),
  })
}

export function useCalendarEventTemplate() {
  return useQuery({
    queryKey: appointmentKeys.calendarTemplate,
    queryFn: fetchCalendarEventTemplate,
  })
}

export function useSaveCalendarEventTemplate() {
  return useMutation({
    mutationFn: saveCalendarEventTemplate,
    onSuccess: (template) => queryClient.setQueryData(appointmentKeys.calendarTemplate, template),
  })
}

export function useNotice(audience: NoticeAudience) {
  return useQuery({
    queryKey: appointmentKeys.notice(audience),
    queryFn: () => fetchNotice(audience),
  })
}

export function useSaveNotice(audience: NoticeAudience) {
  return useMutation({
    mutationFn: (values: NoticeUpdate) => saveNotice(audience, values),
    onSuccess: (settings) => queryClient.setQueryData(appointmentKeys.notice(audience), settings),
  })
}

export function useNoticeSender() {
  return useQuery({
    queryKey: appointmentKeys.noticeSender,
    queryFn: fetchNoticeSender,
    // Sin WhatsApp conectado Meta no responde: reintentar no lo arregla.
    retry: false,
  })
}

export function useSaveNoticeSender() {
  return useMutation({
    mutationFn: saveNoticeSender,
    onSuccess: (sender) => {
      queryClient.setQueryData(appointmentKeys.noticeSender, sender)
      // Con número de avisos el aviso al equipo admite plantillas con imagen.
      void queryClient.invalidateQueries({ queryKey: appointmentKeys.notices })
    },
  })
}

export function useLinkNoticeSender() {
  return useMutation({
    mutationFn: linkNoticeSender,
    onSuccess: (sender) => {
      queryClient.setQueryData(appointmentKeys.noticeSender, sender)
      void queryClient.invalidateQueries({ queryKey: appointmentKeys.notices })
    },
  })
}

export function useCopyNoticeTemplates() {
  return useMutation({
    mutationFn: copyNoticeTemplates,
    onSuccess: (sender) => queryClient.setQueryData(appointmentKeys.noticeSender, sender),
  })
}

export function useReminders() {
  return useQuery({ queryKey: appointmentKeys.reminders, queryFn: fetchReminders })
}

/** Una página del historial de recordatorios; se pide solo con el modal abierto. */
export function useReminderHistory(page: number, pageSize: number, status: ReminderStatusFilter = null) {
  return useQuery({
    queryKey: appointmentKeys.reminderHistory(page, pageSize, status),
    queryFn: () => fetchReminderHistory(page, pageSize, status),
    placeholderData: keepPreviousData,
  })
}

/** Vuelve a mandar un recordatorio fallido; el historial se relee entero
 *  porque el reintentado cambia de estado y puede salir del filtro. */
export function useRetryReminder() {
  return useMutation({
    mutationFn: retryReminder,
    onSettled: () => queryClient.invalidateQueries({ queryKey: appointmentKeys.reminderHistoryAll }),
  })
}

export function useSaveReminders() {
  return useMutation({
    mutationFn: (values: ReminderUpdate) => saveReminders(values),
    onSuccess: (settings) => {
      queryClient.setQueryData(appointmentKeys.reminders, settings)
      // Una plantilla nueva en un recordatorio también hay que copiarla a la
      // cuenta propia del número de avisos.
      void queryClient.invalidateQueries({ queryKey: appointmentKeys.noticeSender })
    },
  })
}
