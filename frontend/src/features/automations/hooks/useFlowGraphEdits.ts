import { useCallback, useEffect, useRef } from 'react'
import type { MessageTemplate } from '../../templates/types'
import { edgesAfterRemovingOutput } from '../domain/positionalOutputs'
import { edgesAfterReplyChange, replyAfterActionChange } from '../domain/templateReply'
import { FlowHandle, FlowNodeType as NodeType } from '../domain/automationCatalog'
import type { useFlowEditor } from './useFlowEditor'
import type { useFlowHistory } from './useFlowHistory'
import type { AutomationAction, AutomationConditions, AutomationFlowConditionGroup, AutomationFlowDefinition, AutomationFlowEdge, AutomationFlowNode, AutomationFlowNodeType, QuestionButton, RoundRobinOutput, TemplateReply, WaitAnyCondition } from '../types'
import { createFlowNode, questionFromAction } from '../components/flow/flowBuilderModel'

type FlowDispatch = ReturnType<typeof useFlowEditor>[1]
type SetFlow = ReturnType<typeof useFlowHistory<AutomationFlowDefinition>>['commit']

function isEditableTarget(target: EventTarget | null) {
  return target instanceof HTMLElement
    && !!target.closest('input, textarea, select, [contenteditable="true"]')
}

interface FlowGraphEditsInput {
  flow: AutomationFlowDefinition
  setFlow: SetFlow
  dispatch: FlowDispatch
  selected: AutomationFlowNode | null
  automaticTemplates: MessageTemplate[]
  history: { undo: () => void; redo: () => void; canUndo: boolean; canRedo: boolean }
}

/** Cada cambio al grafo del flujo (bloques y conexiones) y los atajos de
 *  teclado que los disparan. Todo pasa por `setFlow`, así se puede deshacer. */
export function useFlowGraphEdits({ flow, setFlow, dispatch, selected, automaticTemplates, history }: FlowGraphEditsInput) {
  const { undo, redo, canUndo, canRedo } = history
  const copiedNodeRef = useRef<AutomationFlowNode | null>(null)
  const duplicateNode = useCallback((source: AutomationFlowNode) => {
    if (source.type === NodeType.Trigger) {
      dispatch({ type: 'fail', message: 'El inicio es único y no se puede copiar.' })
      return
    }
    const duplicate = {
      ...structuredClone(source),
      id: `${source.type}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      position: { x: source.position.x + 40, y: source.position.y + 40 },
    } as AutomationFlowNode
    setFlow(current => ({ ...current, nodes: [...current.nodes, duplicate] }))
    dispatch({ type: 'select', nodeId: duplicate.id })
    copiedNodeRef.current = structuredClone(duplicate)
    dispatch({ type: 'clearFeedback' })
  }, [setFlow, dispatch])

  useEffect(() => {
    function handleBuilderShortcut(event: KeyboardEvent) {
      if ((!event.ctrlKey && !event.metaKey) || event.altKey || isEditableTarget(event.target)) return
      const key = event.key.toLowerCase()
      const wantsUndo = key === 'z' && !event.shiftKey
      const wantsRedo = key === 'y' || (key === 'z' && event.shiftKey)
      if (wantsUndo && canUndo) {
        event.preventDefault()
        undo()
      } else if (wantsRedo && canRedo) {
        event.preventDefault()
        redo()
      } else if (key === 'c' && selected && selected.type !== NodeType.Trigger) {
        event.preventDefault()
        copiedNodeRef.current = structuredClone(selected)
        dispatch({ type: 'notify', message: 'Paso copiado. Pégalo con Cmd+V o Ctrl+V.' })
      } else if (key === 'v' && copiedNodeRef.current) {
        event.preventDefault()
        duplicateNode(copiedNodeRef.current)
      } else if (key === 'd' && selected && selected.type !== NodeType.Trigger) {
        event.preventDefault()
        duplicateNode(selected)
      }
    }
    window.addEventListener('keydown', handleBuilderShortcut)
    return () => window.removeEventListener('keydown', handleBuilderShortcut)
  }, [canRedo, canUndo, dispatch, duplicateNode, redo, selected, undo])

  function replaceNode(nextNode: AutomationFlowNode) {
    setFlow(current => ({
      ...current,
      nodes: current.nodes.map(node => node.id === nextNode.id ? nextNode : node),
    }), `node:${nextNode.id}`)
  }

  function replaceSelectedAction(nextAction: AutomationAction) {
    if (!selected || selected.type !== NodeType.Action) return
    replaceActionStep(selected, nextAction, replyAfterActionChange(selected.data.reply, selected.data.action, nextAction, automaticTemplates))
  }

  /** Cambia la acción o su «Seguir según el botón que toque», y quita las
   *  conexiones de las salidas que el paso deja de tener (mismo saneo que
   *  replaceWaitAnyConditions). */
  function replaceActionStep(node: Extract<AutomationFlowNode, { type: typeof NodeType.Action }>, action: AutomationAction, reply: TemplateReply | undefined) {
    setFlow(current => ({
      ...current,
      nodes: current.nodes.map(item => item.id === node.id ? { ...node, data: reply ? { action, reply } : { action } } : item),
      edges: edgesAfterReplyChange(current.edges, node.id, node.data.reply, reply),
    }), `node:${node.id}`)
  }

  /** «Enviar mensaje con botones»: el paso pasa a ser una Pregunta. Sus
   *  salidas son otras (una por botón, «Otra respuesta» y «Sin respuesta»), así
   *  que las conexiones que salían de él se quitan, igual que al encender
   *  «Seguir según el botón»: dejar «Siguiente» colgando de una salida que ya
   *  no existe publicaría una ruta que nadie eligió. Un Ctrl+Z lo deshace. */
  function convertActionToQuestion(node: Extract<AutomationFlowNode, { type: typeof NodeType.Action }>) {
    setFlow(current => ({
      ...current,
      nodes: current.nodes.map(item => item.id === node.id ? questionFromAction(node) : item),
      edges: current.edges.filter(edge => edge.source !== node.id),
    }))
    dispatch({ type: 'notify', message: 'El paso ahora es una Pregunta con botones. Escribe el mensaje y los botones, y conecta la salida de cada uno.' })
  }

  function replaceConditionGroups(
    node: Extract<AutomationFlowNode, { type: typeof NodeType.Condition }>,
    groups: AutomationFlowConditionGroup[],
  ) {
    const validHandles = new Set<string>([FlowHandle.No, ...groups.map(group => group.id)])
    setFlow(current => ({
      ...current,
      nodes: current.nodes.map(item => item.id === node.id
        ? { ...node, data: { condition_groups: groups } }
        : item),
      edges: current.edges.filter(edge => edge.source !== node.id || validHandles.has(edge.source_handle)),
    }), `condition-groups:${node.id}`)
  }

  /** Igual que replaceNode pero además descarta cualquier conexión que
   *  apuntaba a una condición que ya no existe (ej. se destildó "hasta
   *  recibir mensaje") — si no, quedaría una arista apuntando a un handle
   *  que el lienzo ya no dibuja. */
  function replaceWaitAnyConditions(node: Extract<AutomationFlowNode, { type: typeof NodeType.WaitAny }>, conditions: WaitAnyCondition[]) {
    const validHandles = new Set<string>(conditions.map(condition => condition.id))
    setFlow(current => ({
      ...current,
      nodes: current.nodes.map(item => item.id === node.id ? { ...node, data: { conditions } } : item),
      edges: current.edges.filter(edge => edge.source !== node.id || validHandles.has(edge.source_handle)),
    }), `node:${node.id}`)
  }

  /** Mismo saneo que replaceWaitAnyConditions, para cuando se quita un botón
   *  de una Pregunta: "other"/"timeout"/"media" siempre quedan válidos. */
  /** `removedIndex` es el botón que se quitó, si el cambio fue quitar uno:
   *  las conexiones de los siguientes bajan un número con ellos. */
  function replaceQuestionButtons(node: Extract<AutomationFlowNode, { type: typeof NodeType.Question }>, buttons: QuestionButton[], removedIndex?: number) {
    setFlow(current => ({
      ...current,
      nodes: current.nodes.map(item => item.id === node.id ? { ...node, data: { ...node.data, buttons } } : item),
      edges: removedIndex === undefined ? current.edges : edgesAfterRemovingOutput(current.edges, node.id, 'btn_', removedIndex),
    }), `node:${node.id}`)
  }

  /** Igual que replaceQuestionButtons: al quitar una salida del reparto las
   *  siguientes bajan un número y sus conexiones bajan con ellas. */
  function replaceRoundRobinOutputs(node: Extract<AutomationFlowNode, { type: typeof NodeType.RoundRobin }>, outputs: RoundRobinOutput[], removedIndex?: number) {
    setFlow(current => ({
      ...current,
      nodes: current.nodes.map(item => item.id === node.id ? { ...node, data: { outputs } } : item),
      edges: removedIndex === undefined ? current.edges : edgesAfterRemovingOutput(current.edges, node.id, 'out_', removedIndex),
    }), `node:${node.id}`)
  }

  function updateEntryConditions(conditions: AutomationConditions) {
    setFlow(current => ({ ...current, conditions }), 'entry-conditions')
  }

  const addNode = useCallback((type: AutomationFlowNodeType, position: { x: number; y: number }, from?: { source: string; handle: string }) => {
    if (type === NodeType.Trigger) {
      dispatch({ type: 'fail', message: 'La automatización solo puede tener un inicio.' })
      return null
    }
    const id = `${type}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
    // Con `from` (se soltó una conexión en el vacío) el bloque nace conectado,
    // en el mismo cambio: un solo Ctrl+Z deshace bloque y conexión. Como al
    // conectar a mano, esa salida deja de apuntar a donde apuntaba.
    const edge: AutomationFlowEdge | null = from
      ? { id: `edge-${from.source}-${from.handle}-${id}`, source: from.source, target: id, source_handle: from.handle }
      : null
    setFlow(current => ({
      ...current,
      nodes: [...current.nodes, createFlowNode(type, id, position.x, position.y)],
      edges: edge
        ? [...current.edges.filter(item => !(item.source === edge.source && item.source_handle === edge.source_handle)), edge]
        : current.edges,
    }))
    dispatch({ type: 'select', nodeId: id })
    dispatch({ type: 'clearFeedback' })
    return id
  }, [setFlow, dispatch])


  // La comprobación del disparador se hace antes de actualizar, leyendo `flow`
  // de las dependencias. Antes vivía dentro del updater de setFlow, que debe
  // ser puro: React puede ejecutarlo más de una vez, y el setError anidado
  // podía repetirse o disparar sobre un estado que nunca llegó a confirmarse.
  const removeNodes = useCallback((nodeIds: string[]) => {
    const requested = new Set(nodeIds)
    const removable = new Set(
      flow.nodes
        .filter(node => requested.has(node.id) && node.type !== NodeType.Trigger)
        .map(node => node.id),
    )
    if (removable.size === 0) {
      if (flow.nodes.some(node => requested.has(node.id) && node.type === NodeType.Trigger)) {
        dispatch({ type: 'fail', message: 'El inicio no se puede borrar, pero puedes cambiar su evento en el panel derecho.' })
      }
      return
    }
    if (flow.nodes.some(node => requested.has(node.id) && node.type === NodeType.Trigger)) {
      dispatch({ type: 'fail', message: 'Se borraron los pasos elegidos, menos el inicio, que no se puede borrar.' })
    } else {
      dispatch({ type: 'clearFeedback' })
    }
    setFlow(current => ({
      ...current,
      nodes: current.nodes.filter(item => !removable.has(item.id)),
      edges: current.edges.filter(edge => !removable.has(edge.source) && !removable.has(edge.target)),
    }))
    dispatch({ type: 'deselectRemoved', removedIds: removable })
  }, [flow, setFlow, dispatch])

  const moveNodes = useCallback((moves: Array<{ id: string; position: { x: number; y: number } }>) => {
    const positions = new Map(moves.map(move => [move.id, move.position]))
    setFlow(current => ({
      ...current,
      nodes: current.nodes.map(node => {
        const position = positions.get(node.id)
        return position ? { ...node, position } : node
      }),
    }))
  }, [setFlow])

  const connectNodes = useCallback((edge: AutomationFlowEdge) => {
    dispatch({ type: 'clearFeedback' })
    setFlow(current => ({
      ...current,
      // Una salida solo puede apuntar a un destino: reconectar reemplaza la
      // conexión anterior de ese mismo handle en vez de sumar una segunda.
      edges: [
        ...current.edges.filter(
          item => !(item.source === edge.source && item.source_handle === edge.source_handle),
        ),
        edge,
      ],
    }))
  }, [setFlow, dispatch])

  const removeEdge = useCallback((edgeId: string) => {
    setFlow(current => ({ ...current, edges: current.edges.filter(edge => edge.id !== edgeId) }))
  }, [setFlow])

  function autoLayout() {
    const trigger = flow.nodes.find(node => node.type === NodeType.Trigger)
    if (!trigger) return
    const levels = new Map<string, number>([[trigger.id, 0]])
    const queue = [trigger.id]
    while (queue.length) {
      const source = queue.shift()!
      const level = levels.get(source) ?? 0
      flow.edges.filter(edge => edge.source === source).forEach(edge => {
        if (!levels.has(edge.target)) { levels.set(edge.target, level + 1); queue.push(edge.target) }
      })
    }
    const groups = new Map<number, string[]>()
    flow.nodes.forEach(node => {
      const level = levels.get(node.id) ?? Math.max(1, levels.size)
      groups.set(level, [...(groups.get(level) ?? []), node.id])
    })
    setFlow(current => ({
      ...current,
      nodes: current.nodes.map(node => {
        const level = levels.get(node.id) ?? Math.max(1, levels.size)
        const group = groups.get(level) ?? [node.id]
        const row = group.indexOf(node.id)
        return { ...node, position: { x: 60 + level * 370, y: 100 + row * 260 } }
      }),
    }))
  }

  return {
    duplicateNode, replaceNode, replaceSelectedAction, replaceActionStep, convertActionToQuestion, replaceConditionGroups,
    replaceWaitAnyConditions, replaceQuestionButtons, replaceRoundRobinOutputs, updateEntryConditions,
    addNode, removeNodes, moveNodes, connectNodes, removeEdge, autoLayout,
  }
}

export type FlowGraphEdits = ReturnType<typeof useFlowGraphEdits>
