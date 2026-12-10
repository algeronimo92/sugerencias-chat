import type { ApiSchemas } from '../../../shared/http/contract'
import type { ValueOf } from '../../../shared/types'

export const AutomationTrigger = {
  LeadCreated: 'lead_created',
  ConversationStarted: 'conversation_started',
  StageChanged: 'stage_changed',
  MessageReceived: 'message_received',
  SellerResponseOverdue: 'seller_response_overdue',
  CustomerResponseOverdue: 'customer_response_overdue',
  TaskDue: 'task_due',
  Manual: 'manual',
} as const
export type AutomationTriggerValue = ValueOf<typeof AutomationTrigger>

export const AUTOMATION_TRIGGERS = [
  { value: AutomationTrigger.LeadCreated, label: 'Lead nuevo', description: 'Cuando se registra un contacto por primera vez. Pasa una sola vez por contacto.' },
  { value: AutomationTrigger.ConversationStarted, label: 'Conversación nueva', description: 'Cuando un mensaje del cliente abre una conversación que estaba cerrada, sea un contacto nuevo o uno que vuelve a escribir.' },
  { value: AutomationTrigger.StageChanged, label: 'Cambio de etapa', description: 'Cuando alguien del equipo o la IA cambia la etapa del lead.' },
  { value: AutomationTrigger.MessageReceived, label: 'Mensaje recibido', description: 'Cuando llega un nuevo mensaje del cliente.' },
  { value: AutomationTrigger.SellerResponseOverdue, label: 'Vendedor sin responder', description: 'El último mensaje es del cliente y vence el tiempo configurado.' },
  { value: AutomationTrigger.CustomerResponseOverdue, label: 'Cliente sin responder', description: 'El último mensaje es del vendedor y vence el tiempo configurado.' },
  { value: AutomationTrigger.TaskDue, label: 'Tarea vencida', description: 'Cuando una tarea pendiente llega a su fecha límite.' },
  { value: AutomationTrigger.Manual, label: 'La lanza tu equipo desde el chat', description: 'Tu equipo la lanza con el botón «Iniciar automatización» dentro del chat de un lead.' },
] as const satisfies ReadonlyArray<{
  value: AutomationTriggerValue
  label: string
  description: string
}>

export const RESPONSE_OVERDUE_TRIGGERS: ReadonlySet<AutomationTriggerValue> = new Set([
  AutomationTrigger.SellerResponseOverdue,
  AutomationTrigger.CustomerResponseOverdue,
])

export const AutomationActionType = {
  CreateTask: 'create_task',
  AssignSeller: 'assign_seller',
  AddTag: 'add_tag',
  RemoveTag: 'remove_tag',
  ChangeStage: 'change_stage',
  Notify: 'notify',
  SendTemplate: 'send_template',
  SendMessage: 'send_message',
  ChangeService: 'change_service',
  SetConversationState: 'set_conversation_state',
  SendAudio: 'send_audio',
  SendAttachment: 'send_attachment',
  SendMedia: 'send_media',
  ReactToLastCustomerMessage: 'react_to_last_customer_message',
} as const
export type AutomationActionTypeValue = ValueOf<typeof AutomationActionType>

export const AUTOMATION_ACTION_LABELS = {
  [AutomationActionType.CreateTask]: 'Crear tarea',
  [AutomationActionType.AssignSeller]: 'Asignar vendedor',
  [AutomationActionType.AddTag]: 'Agregar etiqueta',
  [AutomationActionType.RemoveTag]: 'Quitar etiqueta',
  [AutomationActionType.ChangeStage]: 'Cambiar etapa',
  [AutomationActionType.Notify]: 'Notificar al equipo',
  [AutomationActionType.SendTemplate]: 'Enviar plantilla de WhatsApp',
  [AutomationActionType.SendMessage]: 'Enviar mensaje de texto',
  [AutomationActionType.ChangeService]: 'Cambiar/quitar servicio de interés',
  [AutomationActionType.SetConversationState]: 'Abrir o cerrar conversación',
  [AutomationActionType.SendAudio]: 'Enviar audio',
  [AutomationActionType.SendAttachment]: 'Enviar archivo sin texto',
  [AutomationActionType.SendMedia]: 'Enviar archivo con texto',
  [AutomationActionType.ReactToLastCustomerMessage]: 'Reaccionar al último mensaje del cliente',
} satisfies Record<AutomationActionTypeValue, string>

/**
 * Las acciones agrupadas por lo que hacen, en el selector (2026-11-09). Antes
 * eran 14 opciones seguidas, sin orden: "Cambiar servicio" quedaba entre las
 * de mensajes y se usó para marcar de qué anuncio venía un lead, que es lo
 * que hace una etiqueta.
 */
export const AUTOMATION_ACTION_GROUPS: ReadonlyArray<{ label: string; types: readonly AutomationActionTypeValue[] }> = [
  {
    label: 'Escribirle al cliente',
    types: [
      AutomationActionType.SendMessage,
      AutomationActionType.SendTemplate,
      AutomationActionType.SendMedia,
      AutomationActionType.SendAttachment,
      AutomationActionType.SendAudio,
      AutomationActionType.ReactToLastCustomerMessage,
    ],
  },
  {
    label: 'Ordenar el lead',
    types: [
      AutomationActionType.AddTag,
      AutomationActionType.RemoveTag,
      AutomationActionType.ChangeStage,
      AutomationActionType.ChangeService,
      AutomationActionType.AssignSeller,
    ],
  },
  { label: 'Avisar al equipo', types: [AutomationActionType.CreateTask, AutomationActionType.Notify] },
  { label: 'Conversación', types: [AutomationActionType.SetConversationState] },
]

/**
 * «Enviar mensaje con botones» en el selector de acción (2026-12-09).
 *
 * No es una acción: es el bloque Pregunta, que vive aparte en la paleta porque
 * tiene una salida por botón. Pero quien quiere mandar botones los busca acá,
 * entre las formas de escribirle al cliente, no los encuentra y concluye que
 * no se puede. Elegir esta opción convierte el paso en una Pregunta.
 */
export const BUTTONS_MESSAGE_OPTION = 'question_buttons'
export const BUTTONS_MESSAGE_LABEL = 'Enviar mensaje con botones'

export const AUTOMATION_REACTION_EMOJIS = ['👍', '❤️', '😂', '😮', '😢', '🙏'] as const

export const FlowNodeType = {
  Trigger: 'trigger',
  Condition: 'condition',
  Action: 'action',
  InvokeFlow: 'invoke_flow',
  Wait: 'wait',
  WaitAny: 'wait_any',
  Question: 'question',
  RoundRobin: 'round_robin',
  End: 'end',
} as const
export type FlowNodeTypeValue = ValueOf<typeof FlowNodeType>

export const FLOW_NODE_LABELS = {
  [FlowNodeType.Trigger]: 'Cómo empieza',
  [FlowNodeType.Condition]: 'Condición',
  [FlowNodeType.Action]: 'Acción',
  [FlowNodeType.InvokeFlow]: 'Iniciar otra automatización',
  // `wait` se conserva únicamente para leer flujos antiguos. En el editor,
  // ambos formatos se presentan como un único paso Espera (`wait_any`).
  [FlowNodeType.Wait]: 'Espera',
  [FlowNodeType.WaitAny]: 'Espera',
  [FlowNodeType.Question]: 'Pregunta (botones)',
  [FlowNodeType.RoundRobin]: 'Reparto por turnos',
  [FlowNodeType.End]: 'Fin',
} satisfies Record<FlowNodeTypeValue, string>

/** Pasos que no son ni acción ni bloque: las condiciones de entrada (Probar)
 *  y el fallo general del flujo, que el backend anota con `failure_type`
 *  «flow» cuando no puede atribuirlo a un bloque. */
const STEP_ONLY_LABELS: Record<string, string> = {
  entry_conditions: 'Condiciones de entrada',
  flow: 'Automatización',
}

/** Etiqueta de un paso de `action_results`. Un bloque Acción guarda ahí el
 *  tipo de acción; los demás, el tipo de nodo — el mismo campo lleva las dos
 *  cosas, así que la búsqueda va contra los dos catálogos. */
export function automationStepLabel(type: string | null | undefined): string {
  if (!type) return 'Paso'
  if (Object.hasOwn(STEP_ONLY_LABELS, type)) return STEP_ONLY_LABELS[type]
  if (type in AUTOMATION_ACTION_LABELS) return AUTOMATION_ACTION_LABELS[type as AutomationActionTypeValue]
  if (type in FLOW_NODE_LABELS) return FLOW_NODE_LABELS[type as FlowNodeTypeValue]
  return type
}

/** Tope de salidas de un bloque Round robin (mismo valor que valida el
 *  backend en MAX_ROUND_ROBIN_OUTPUTS). */
export const MAX_ROUND_ROBIN_OUTPUTS = 10

/** Código con el que el backend marca una ejecución que falló porque la
 *  ventana de atención de 24 h estaba cerrada (ExecutionErrorCode del
 *  backend; la notificación del fallo lo repite en su metadata). Es lo único
 *  que habilita la autorización del admin para reintentarla ignorando la
 *  ventana. */
export const SERVICE_WINDOW_ERROR_CODE = 'service_window_closed' satisfies ApiSchemas['ExecutionErrorCode']

/** Un fallo de ejecución causado por la ventana cerrada. */
export function isServiceWindowFailure(execution: { error_code?: string | null }): boolean {
  return execution.error_code === SERVICE_WINDOW_ERROR_CODE
}

export const WaitAnyConditionKind = {
  Timer: 'timer',
  Message: 'message',
  BusinessHours: 'business_hours',
  MediaPlayed: 'media_played',
  MediaReceived: 'media_received',
} as const
export type WaitAnyConditionKindValue = ValueOf<typeof WaitAnyConditionKind>

export const WAIT_ANY_CONDITION_LABELS = {
  [WaitAnyConditionKind.Timer]: 'Temporizador',
  [WaitAnyConditionKind.Message]: 'Respondió con un mensaje',
  [WaitAnyConditionKind.BusinessHours]: 'Fuera del horario de atención',
  [WaitAnyConditionKind.MediaPlayed]: 'Vio o escuchó lo enviado',
  [WaitAnyConditionKind.MediaReceived]: 'Mandó una foto o archivo',
} satisfies Record<WaitAnyConditionKindValue, string>

/** Handles fijos del nodo Pregunta que no dependen de los botones
 *  configurados (a diferencia de btn_1..btn_n, que sí). */
export const QuestionHandle = {
  Other: 'other',
  Timeout: 'timeout',
  Media: 'media',
} as const
export type QuestionHandleValue = ValueOf<typeof QuestionHandle>

export const QUESTION_HANDLE_LABELS = {
  [QuestionHandle.Other]: 'Otra respuesta',
  [QuestionHandle.Timeout]: 'Sin respuesta',
  [QuestionHandle.Media]: 'Mandó una foto',
} satisfies Record<QuestionHandleValue, string>

export const FlowConditionType = {
  StageEquals: 'stage_equals',
  OriginContains: 'origin_contains',
  ServiceContains: 'service_contains',
  MessageContains: 'message_contains',
  MessageEquals: 'message_equals',
  MessageNotContains: 'message_not_contains',
  MediaAnalysisContains: 'media_analysis_contains',
  ReplyIdEquals: 'reply_id_equals',
  MessageTypeEquals: 'message_type_equals',
  SellerEquals: 'seller_equals',
  TagPresent: 'tag_present',
  WhatsAppWindowOpen: 'whatsapp_window_open',
  BusinessHours: 'business_hours',
} as const
export type FlowConditionTypeValue = ValueOf<typeof FlowConditionType>

export const FLOW_CONDITION_LABELS = {
  [FlowConditionType.StageEquals]: 'Etapa es',
  [FlowConditionType.OriginContains]: 'Origen contiene',
  [FlowConditionType.ServiceContains]: 'Servicio de interés contiene',
  [FlowConditionType.MessageContains]: 'Mensaje contiene',
  [FlowConditionType.MessageEquals]: 'Mensaje es igual a',
  [FlowConditionType.MessageNotContains]: 'Mensaje no contiene',
  [FlowConditionType.MediaAnalysisContains]: 'Descripción del archivo contiene',
  [FlowConditionType.ReplyIdEquals]: 'La respuesta elegida es',
  [FlowConditionType.MessageTypeEquals]: 'El mensaje es de tipo',
  [FlowConditionType.SellerEquals]: 'Vendedor es',
  [FlowConditionType.TagPresent]: 'Tiene etiqueta',
  [FlowConditionType.WhatsAppWindowOpen]: 'Ventana de 24 h abierta',
  [FlowConditionType.BusinessHours]: 'Está en el horario de atención',
} satisfies Record<FlowConditionTypeValue, string>

export const FlowHandle = {
  Next: 'next',
  Yes: 'yes',
  No: 'no',
} as const
export type FlowHandleValue = ValueOf<typeof FlowHandle>

export const AutomationExecutionStatus = {
  Scheduled: 'scheduled',
  Running: 'running',
  // Congelada por la pausa del lead: no es terminal, conserva lo que le
  // faltaba y retoma cuando el vendedor reanuda.
  Paused: 'paused',
  Completed: 'completed',
  Failed: 'failed',
  // No aplicó: el motor decidió no correrla. Nadie la detuvo.
  Skipped: 'skipped',
  // Alguien la detuvo: se canceló a mano, o pausaron o eliminaron la automatización.
  Cancelled: 'cancelled',
} as const
export type AutomationExecutionStatusValue = ValueOf<typeof AutomationExecutionStatus>

/** Estados no terminales: el flujo sigue activo sobre el lead. */
export const ACTIVE_EXECUTION_STATUSES: AutomationExecutionStatusValue[] = [
  AutomationExecutionStatus.Scheduled,
  AutomationExecutionStatus.Running,
  AutomationExecutionStatus.Paused,
]

export const NotificationType = {
  InternalNoteMention: 'internal_note_mention',
  Automation: 'automation',
  IssueReport: 'issue_report',
  Appointment: 'appointment',
  AppointmentChange: 'appointment_change',
  AppointmentEventMissing: 'appointment_event_missing',
  ServiceWindowClosed: 'service_window_closed',
  MissedCall: 'missed_call',
  CallPermissionGranted: 'call_permission_granted',
  CallsPaused: 'calls_paused',
  AppointmentRemindersBlocked: 'appointment_reminders_blocked',
} as const
export type NotificationTypeValue = ValueOf<typeof NotificationType>

export const AutomationRecipient = {
  Seller: 'seller',
  Specific: 'specific',
} as const
export type AutomationRecipientValue = ValueOf<typeof AutomationRecipient>

/** "2h 5min", "30s", "1h" — nunca vacío, para el título del nodo Esperar. */
export function formatWaitDuration(totalSeconds: number): string {
  const hours = Math.floor(totalSeconds / 3600)
  const minutes = Math.floor((totalSeconds % 3600) / 60)
  const seconds = totalSeconds % 60
  const parts: string[] = []
  if (hours) parts.push(`${hours}h`)
  if (minutes) parts.push(`${minutes}min`)
  if (seconds || parts.length === 0) parts.push(`${seconds}s`)
  return parts.join(' ')
}

/**
 * El nombre de la salida «Sin respuesta» con su plazo: «Sin respuesta tras 24h».
 *
 * El 2026-11-27 Alan, mirando el paso en el lienzo, preguntó cuánto tiempo era
 * «sin respuesta» y si se podía cambiar: el plazo solo se veía en el panel del
 * paso. «tras» y no «en»: «Sin respuesta en 24h» se lee también como «lleva
 * 24 h sin responder». El Historial sigue diciendo «Sin respuesta» a secas: el
 * plazo de hoy puede no ser el de aquella ejecución.
 */
export function noReplyLabel(timeoutSeconds: number | null | undefined): string {
  const delay = noReplyDelay(timeoutSeconds)
  return delay ? `${QUESTION_HANDLE_LABELS[QuestionHandle.Timeout]} ${delay}` : QUESTION_HANDLE_LABELS[QuestionHandle.Timeout]
}

/** Solo el plazo («tras 24h»), para dibujarlo aparte del nombre: en la fila
 *  del lienzo el nombre se puede cortar, el plazo no. */
export function noReplyDelay(timeoutSeconds: number | null | undefined): string {
  return timeoutSeconds && timeoutSeconds > 0 ? `tras ${formatWaitDuration(timeoutSeconds)}` : ''
}

/** Bajo el campo del plazo, para ligarlo con la salida que dispara. */
export const NO_REPLY_HELP = 'Si el cliente no responde en este tiempo, el paso sigue por «Sin respuesta».'

export function isAutomationTrigger(value: string): value is AutomationTriggerValue {
  return Object.values(AutomationTrigger).some(item => item === value)
}

export function isAutomationActionType(value: string): value is AutomationActionTypeValue {
  return Object.values(AutomationActionType).some(item => item === value)
}

export function isFlowConditionType(value: string): value is FlowConditionTypeValue {
  return Object.values(FlowConditionType).some(item => item === value)
}

export function assertNever(value: never): never {
  throw new Error(`Valor de dominio no contemplado: ${JSON.stringify(value)}`)
}
