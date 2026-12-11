/**
 * Claves de caché de React Query de esta feature. Son el contrato con el que
 * otras features y el tiempo real refrescan sus datos: nadie escribe una clave
 * a mano fuera de un `keys.ts` (lo verifica src/test/architecture.test.ts).
 * Cada `all` es el prefijo de su familia: invalidarlo alcanza a todas sus
 * variantes.
 */

export const appointmentKeys = {
  all: ['appointments'] as const,
  // Dentro de `all`: confirmar un cambio o agendar refresca también la cita.
  detail: (appointmentId: number) => ['appointments', 'detail', appointmentId] as const,
  // Fuera de `all`: refrescar el historial de citas no tiene por qué releer
  // la plantilla del evento.
  calendarTemplate: ['appointment-calendar-template'] as const,
  // Los avisos de cita tampoco cambian cuando se agenda una cita.
  notices: ['appointment-notice'] as const,
  notice: (audience: 'client' | 'staff') => ['appointment-notice', audience] as const,
  // Desde qué número salen los avisos: cambia qué plantillas ofrece cada aviso.
  noticeSender: ['appointment-notice', 'sender'] as const,
  // Dentro de `notices`: elegir otro número de avisos cambia qué plantillas
  // ofrecen y si pueden salir.
  reminders: ['appointment-notice', 'reminders'] as const,
  // Aparte de `reminders`: guardar la configuración no cambia lo que ya salió.
  reminderHistoryAll: ['appointment-reminder-history'] as const,
  reminderHistory: (page: number, pageSize: number, status: string | null = null) =>
    ['appointment-reminder-history', page, pageSize, status] as const,
  // Moneda del negocio para el símbolo del adelanto: cambia casi nunca.
  businessCurrency: ['appointment-business-currency'] as const,
  // Si las citas se envían al ERP: decide qué pide el formulario de cita.
  erpConfig: ['appointment-erp-config'] as const,
}
