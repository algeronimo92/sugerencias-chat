/** Modelo del constructor de flujos: valores por defecto, compatibilidad con
 *  borradores viejos y cómo se nombra cada bloque. Sin estado ni pedidos. */
import { META_CONTRACT } from '../../../whatsapp/public/metaContract'
import { INITIAL_LEAD_STAGE } from '../../../leads/public/leadStageMeta'
import { AutomationActionType as ActionType, assertNever, AutomationRecipient, FlowConditionType as ConditionType, FlowHandle, noReplyLabel, FlowNodeType as NodeType, QuestionHandle, AutomationTrigger as TriggerType, WaitAnyConditionKind } from '../../domain/automationCatalog'
import { TaskPriorityValue, TaskTypeValue } from '../../../tasks/public/taskCatalog'
import { flowNodeSummary } from '../../domain/flowNodeView'
import type { AutomationAction, AutomationActionType, AutomationFlowConditionGroup, AutomationFlowConditionItem, AutomationFlowConditionType, AutomationFlowDefinition, AutomationFlowNode, AutomationFlowNodeType, AutomationRule, QuestionButton, RoundRobinOutput } from '../../types'
import { EDGE_LABELS } from './flowCanvasEdges'
import { INBOUND_MESSAGE_TYPE_OPTIONS } from '../../domain/inboundMessageTypes'

export const fieldClass = 'w-full rounded-lg border border-line bg-surface px-2.5 py-2 text-xs text-fg outline-none focus:border-accent focus:ring-2 focus:ring-accent/20 dark:bg-surface-raised'

/** Condiciones que se comparan contra un texto libre que escribe el usuario.
 *  `MediaAnalysisContains` entra acá aunque no mire el mensaje del cliente
 *  sino la descripción que la IA generó del adjunto: la caja de texto es la
 *  misma, sólo cambia contra qué se compara. */
export const MESSAGE_CONDITION_TYPES = new Set<AutomationFlowConditionType>([
  ConditionType.MessageContains,
  ConditionType.MessageEquals,
  ConditionType.MessageNotContains,
  ConditionType.MediaAnalysisContains,
])

export const REPLY_ID_MAX_LENGTH = META_CONTRACT.limits.button_id

export function defaultConditionValue(type: AutomationFlowConditionType): string | null {
  if (type === ConditionType.StageEquals) return 'nuevo'
  if (type === ConditionType.MessageTypeEquals) return INBOUND_MESSAGE_TYPE_OPTIONS[0].value
  if (MESSAGE_CONDITION_TYPES.has(type) || type === ConditionType.ReplyIdEquals) return ''
  return null
}

export function conditionGroups(
  data: Extract<AutomationFlowNode, { type: typeof NodeType.Condition }>['data'],
  nodeId = 'condition',
): AutomationFlowConditionGroup[] {
  if (data.condition_groups?.length) return data.condition_groups
  return [{
    id: `${nodeId}-group-1`,
    conditions: [{
      id: `${nodeId}-rule-1`,
      condition_type: data.condition_type ?? ConditionType.StageEquals,
      value: data.value ?? 'nuevo',
    }],
  }]
}

export function newConditionItem(type: AutomationFlowConditionType = ConditionType.MessageContains): AutomationFlowConditionItem {
  const id = `rule-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
  return { id, condition_type: type, value: defaultConditionValue(type) }
}

export function defaultAction(type: AutomationActionType): AutomationAction {
  switch (type) {
    case ActionType.CreateTask:
      return { type, title: 'Dar seguimiento a {{nombre}}', description: '', task_type: TaskTypeValue.FollowUp, priority: TaskPriorityValue.Normal, due_minutes: 60, remind_minutes_before: 15, assigned_user_id: null }
    case ActionType.AssignSeller:
      return { type, user_id: null }
    case ActionType.AddTag:
    case ActionType.RemoveTag:
      return { type, tag_id: null }
    case ActionType.ChangeStage:
      // La etapa inicial existe en todo negocio; el resto las define cada uno.
      return { type, stage: INITIAL_LEAD_STAGE }
    case ActionType.Notify:
      return { type, recipient: AutomationRecipient.Seller, user_id: null, title: 'Seguimiento pendiente', body: 'Revisa el lead {{nombre}}.' }
    case ActionType.SendTemplate:
      return { type, template_id: null }
    case ActionType.SendMessage:
      return { type, text: '' }
    case ActionType.ChangeService:
      return { type, service: null }
    case ActionType.SetConversationState:
      return { type, state: 'closed' }
    case ActionType.SendAudio:
      return { type, media_asset_id: null }
    case ActionType.SendAttachment:
      return { type, media_asset_id: null }
    case ActionType.SendMedia:
      return { type, media_asset_id: null, caption: '' }
    case ActionType.ReactToLastCustomerMessage:
      return { type, emoji: '❤️' }
    default:
      return assertNever(type)
  }
}

export function initialFlow(): AutomationFlowDefinition {
  return {
    conditions: {},
    nodes: [
      { id: 'trigger-1', type: NodeType.Trigger, position: { x: 70, y: 220 }, data: { trigger_type: TriggerType.LeadCreated } },
      { id: 'action-1', type: NodeType.Action, position: { x: 390, y: 220 }, data: { action: defaultAction(ActionType.CreateTask) } },
      { id: 'end-1', type: NodeType.End, position: { x: 710, y: 220 }, data: { label: 'Fin', close_conversation: false } },
    ],
    edges: [
      { id: 'edge-trigger-1-action-1', source: 'trigger-1', target: 'action-1', source_handle: FlowHandle.Next },
      { id: 'edge-action-1-end-1', source: 'action-1', target: 'end-1', source_handle: FlowHandle.Next },
    ],
  }
}

export function isFlowDefinition(value: AutomationRule['flow_definition'] | undefined): value is AutomationFlowDefinition {
  return value !== undefined && 'nodes' in value && 'edges' in value && Array.isArray(value.nodes) && Array.isArray(value.edges)
}

export function withDefaultConditions(definition: AutomationFlowDefinition): AutomationFlowDefinition {
  const legacyWaitIds = new Set(
    definition.nodes.filter(node => node.type === NodeType.Wait).map(node => node.id),
  )
  const legacyConditionGroupIds = new Map(
    definition.nodes
      .filter((node): node is Extract<AutomationFlowNode, { type: typeof NodeType.Condition }> => (
        node.type === NodeType.Condition && !node.data.condition_groups?.length
      ))
      .map(node => [node.id, `${node.id}-group-1`]),
  )
  return {
    ...definition,
    conditions: definition.conditions ?? {},
    // Compatibilidad: las pausas antiguas (`wait`) se convierten al único
    // formato editable (`wait_any`) y su salida `next` pasa a ser `timer`.
    // También admite borradores aún más viejos que guardaban `minutes`.
    nodes: definition.nodes.map(node => {
      if (node.type === NodeType.Condition) {
        return { ...node, data: { condition_groups: conditionGroups(node.data, node.id) } }
      }
      if (node.type === NodeType.End) {
        return { ...node, data: { ...node.data, close_conversation: node.data.close_conversation === true } }
      }
      if (node.type !== NodeType.Wait) return node
      const data: { seconds?: number; minutes?: number } = node.data
      const seconds = data.seconds ?? (data.minutes ?? 30) * 60
      return {
        ...node,
        type: NodeType.WaitAny,
        data: { conditions: [{ id: WaitAnyConditionKind.Timer, kind: WaitAnyConditionKind.Timer, seconds }] },
      }
    }),
    edges: definition.edges.map(edge => {
      if (legacyWaitIds.has(edge.source)) {
        return { ...edge, source_handle: WaitAnyConditionKind.Timer }
      }
      const groupId = legacyConditionGroupIds.get(edge.source)
      if (groupId && edge.source_handle === FlowHandle.Yes) {
        return { ...edge, source_handle: groupId }
      }
      return edge
    }),
  }
}

function newQuestionData(text = '') {
  return { text, buttons: [{ id: 'btn_1', label: '' }], timeout_seconds: 1800 }
}

export function createFlowNode(type: AutomationFlowNodeType, id: string, x: number, y: number): AutomationFlowNode {
  const position = { x, y }
  switch (type) {
    case NodeType.Trigger:
      return { id, type, position, data: { trigger_type: TriggerType.LeadCreated } }
    case NodeType.Condition:
      return { id, type, position, data: { condition_groups: [{
        id: `${id}-group-1`,
        conditions: [{ id: `${id}-rule-1`, condition_type: ConditionType.StageEquals, value: 'nuevo' }],
      }] } }
    case NodeType.Action:
      return { id, type, position, data: { action: defaultAction(ActionType.CreateTask) } }
    case NodeType.InvokeFlow:
      return { id, type, position, data: { flow_rule_id: null } }
    // `Wait` solo puede llegar desde un cliente antiguo; crear cualquiera de
    // las dos variantes produce el bloque Pausa unificado.
    case NodeType.Wait:
    case NodeType.WaitAny:
      return { id, type: NodeType.WaitAny, position, data: { conditions: [{ id: WaitAnyConditionKind.Timer, kind: WaitAnyConditionKind.Timer, seconds: 1800 }] } }
    case NodeType.Question:
      return { id, type, position, data: newQuestionData() }
    case NodeType.RoundRobin:
      return { id, type, position, data: { outputs: withPositionalOutputIds(['Salida 1', 'Salida 2']) } }
    case NodeType.End:
      return { id, type, position, data: { label: 'Fin', close_conversation: false } }
    default:
      return assertNever(type)
  }
}


/**
 * La Pregunta en la que se convierte un paso Acción al elegir «Enviar mensaje
 * con botones». Conserva el id y la posición: así el paso sigue en su lugar y
 * lo que llegaba a él sigue llegando. Si era un mensaje de texto, su texto
 * pasa a ser la pregunta, para no volver a escribirlo.
 */
export function questionFromAction(
  node: Extract<AutomationFlowNode, { type: typeof NodeType.Action }>,
): Extract<AutomationFlowNode, { type: typeof NodeType.Question }> {
  const { action } = node.data
  return {
    id: node.id,
    type: NodeType.Question,
    position: node.position,
    data: newQuestionData(action.type === ActionType.SendMessage ? action.text : ''),
  }
}

export function nodeTitle(node: AutomationFlowNode, rules: ReadonlyArray<{ id: number; name: string }> = []) {
  if (node.type !== NodeType.InvokeFlow) return flowNodeSummary(node.type, node.data)
  const flowRuleId = node.data.flow_rule_id
  const invokedFlowName = rules.find(item => item.id === flowRuleId)?.name ?? (flowRuleId ? `Automatización #${flowRuleId}` : undefined)
  return flowNodeSummary(node.type, { invokedFlowName })
}

export function outputHandleLabel(node: AutomationFlowNode, handle: string): string {
  if (node.type === NodeType.RoundRobin) {
    const output = node.data.outputs.find(item => item.id === handle)
    return output ? output.label || handle : handle
  }
  if (node.type === NodeType.Question) {
    const button = node.data.buttons.find(item => item.id === handle)
    if (button) return button.label || handle
    if (handle === QuestionHandle.Timeout) return noReplyLabel(node.data.timeout_seconds)
  }
  if (node.type === NodeType.Action) {
    const button = node.data.reply?.buttons.find(item => item.id === handle)
    if (button) return button.label || handle
    if (handle === QuestionHandle.Timeout) return noReplyLabel(node.data.reply?.timeout_seconds)
  }
  // Sin esto el panel mostraba el nombre interno de la salida ("next").
  if (node.type !== NodeType.Condition) return EDGE_LABELS[handle] ?? (handle === FlowHandle.Next ? 'Siguiente' : handle)
  if (handle === FlowHandle.No) return 'Ninguna'
  const index = conditionGroups(node.data, node.id).findIndex(group => group.id === handle)
  return index >= 0 ? `Salida ${index + 1}` : handle
}

/** El backend reasigna los ids de los botones por posición al publicar
 *  (`btn_1`, `btn_2`, ...) — se deriva igual acá para que el handle que
 *  dibuja el lienzo mientras se edita sea siempre el mismo que va a quedar
 *  publicado. Si se borra un botón del medio, los siguientes corren su id y
 *  sus conexiones corren con ellos (ver `edgesAfterRemovingOutput`). */
export function withPositionalButtonIds(labels: string[]): QuestionButton[] {
  return labels.map((label, index) => ({ id: `btn_${index + 1}`, label }))
}

/** Igual que los botones de Pregunta, el backend reasigna los ids por
 *  posición al publicar (`out_1`, `out_2`, ...): se deriva acá para que el
 *  handle dibujado sea el que va a quedar publicado. */
export function withPositionalOutputIds(labels: string[]): RoundRobinOutput[] {
  return labels.map((label, index) => ({ id: `out_${index + 1}`, label }))
}

