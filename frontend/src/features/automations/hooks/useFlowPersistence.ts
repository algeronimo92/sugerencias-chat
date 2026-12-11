import { useRef, useState } from 'react'
import { toast } from 'sonner'
import { isFlowDefinition, withDefaultConditions } from '../components/flow/flowBuilderModel'
import { useCreateVisualFlow, usePublishVisualFlow, useRestoreFlowVersion, useSaveVisualFlow, useSimulateVisualFlow, useUpdateAutomation } from '../queries'
import type { AutomationFlowDefinition, AutomationRule } from '../types'
import type { useFlowEditor } from './useFlowEditor'
import type { useFlowHistory } from './useFlowHistory'

type History = ReturnType<typeof useFlowHistory<AutomationFlowDefinition>>

interface FlowPersistenceInput {
  rule: AutomationRule | undefined
  flow: AutomationFlowDefinition
  editor: ReturnType<typeof useFlowEditor>[0]
  dispatch: ReturnType<typeof useFlowEditor>[1]
  setFlow: History['commit']
  syncFlow: History['sync']
  failWith: (reason: unknown) => void
  isActive: boolean
  hasUnsavedChanges: boolean
  onClose: () => void
}

/** Guardar, publicar, probar y restaurar versiones del flujo: lo que habla con
 *  el servidor. El lienzo queda alineado con lo que el servidor devolvió. */
export function useFlowPersistence({
  rule, flow, editor, dispatch, setFlow, syncFlow, failWith, isActive, hasUnsavedChanges, onClose,
}: FlowPersistenceInput) {
  const { ruleId, name, publishedVersion } = editor
  const createFlow = useCreateVisualFlow()
  const saveFlow = useSaveVisualFlow()
  const publishFlow = usePublishVisualFlow()
  const simulateFlow = useSimulateVisualFlow()
  const updateRule = useUpdateAutomation()
  const restoreVersion = useRestoreFlowVersion()
  const [confirmPausedPublish, setConfirmPausedPublish] = useState(false)

  // Solo lo leen los handlers: un ref, para que guardar no vuelva a renderizar el editor.
  const liveSaved = useRef({ maxPerHour: rule?.max_executions_per_hour ?? null })

  function applySavedFlow(saved: AutomationRule) {
    let definition: AutomationFlowDefinition | null = null
    if (isFlowDefinition(saved.flow_definition)) {
      definition = withDefaultConditions(saved.flow_definition)
      syncFlow(definition)
    }
    dispatch({ type: 'draftSaved', ruleId: saved.id, name: saved.name, definition })
  }

  async function persistDraft() {
    dispatch({ type: 'clearFeedback' })
    try {
      const saved = ruleId == null
        ? await createFlow.mutateAsync({ name, flow_definition: flow })
        : await saveFlow.mutateAsync({ id: ruleId, name, flow_definition: flow })
      applySavedFlow(saved)
      return saved
    } catch (reason) {
      failWith(reason)
      return null
    }
  }

  async function importFlowJson(flowDefinition: AutomationFlowDefinition) {
    dispatch({ type: 'clearFeedback' })
    const saved = ruleId == null
      ? await createFlow.mutateAsync({ name, flow_definition: flowDefinition })
      : await saveFlow.mutateAsync({ id: ruleId, name, flow_definition: flowDefinition })
    applySavedFlow(saved)
    dispatch({ type: 'select', nodeId: null })
    toast.success('Automatización reemplazada desde JSON.')
  }

  // El máximo por hora se guarda al instante (no va por borrador). Se compara
  // con lo último guardado, no con la regla con la que se abrió el editor:
  // con esa, volver al valor original no se guardaba.
  function commitMaxPerHour(value: number | null) {
    dispatch({ type: 'maxPerHourChanged', value })
    if (ruleId == null || value === liveSaved.current.maxPerHour) return
    updateRule.mutate({ id: ruleId, max_executions_per_hour: value }, {
      onSuccess: () => { liveSaved.current.maxPerHour = value },
      onError: reason => failWith(reason),
    })
  }

  async function restore(version: number) {
    if (ruleId == null) return
    dispatch({ type: 'clearFeedback' })
    try {
      const restored = await restoreVersion.mutateAsync({ id: ruleId, version })
      if (isFlowDefinition(restored.flow_definition)) setFlow(withDefaultConditions(restored.flow_definition))
      dispatch({ type: 'rename', name: restored.name })
      dispatch({ type: 'closeDialog', dialog: 'versions' })
      dispatch({ type: 'versionRestored', version })
    } catch (reason) { failWith(reason) }
  }

  // Publicar activa el flujo. Si ya se había publicado y alguien lo pausó,
  // primero se pregunta: antes se reactivaba sin avisar.
  function requestPublish() {
    if (publishedVersion && !isActive) setConfirmPausedPublish(true)
    else void publish(true)
  }

  /** `fromPausedDialog`: se publica desde la pregunta de flujo pausado, y el
   *  aviso tiene que confirmar lo que se eligió. */
  async function publish(resume: boolean, fromPausedDialog = false) {
    setConfirmPausedPublish(false)
    const saved = await persistDraft()
    if (!saved) return
    try {
      const published = await publishFlow.mutateAsync(saved.id)
      if (!resume) await updateRule.mutateAsync({ id: saved.id, is_active: false })
      // Publicar guarda como borrador la versión validada, que completa campos
      // por defecto (`minutes`, `close_conversation`). Sin tomarla, el lienzo
      // seguía distinto de lo publicado: "Cambios sin publicar" y el botón
      // habilitado justo después de publicar.
      applySavedFlow(published)
      dispatch({
        type: 'published',
        definition: published.published_flow_definition
          ? withDefaultConditions(published.published_flow_definition)
          : null,
        version: published.flow_version,
        pausedChoice: fromPausedDialog ? (resume ? 'resume' : 'keepPaused') : undefined,
      })
    } catch (reason) { failWith(reason) }
  }

  async function simulate(leadId: string) {
    const saved = await persistDraft()
    if (!saved) return null
    try {
      return await simulateFlow.mutateAsync({ id: saved.id, leadId })
    } catch (reason) {
      // El error se ve en la franja del editor (y, si es de un bloque, el
      // lienzo va a él): la ventana de la prueba lo tapaba.
      dispatch({ type: 'closeDialog', dialog: 'simulation' })
      failWith(reason)
      return null
    }
  }

  function requestClose() {
    if (hasUnsavedChanges) dispatch({ type: 'openDialog', dialog: 'exitConfirmation' })
    else onClose()
  }

  async function saveAndClose() {
    const saved = await persistDraft()
    if (saved) onClose()
  }

  return {
    persistDraft, importFlowJson, commitMaxPerHour, restore, requestPublish, publish, simulate,
    requestClose, saveAndClose, confirmPausedPublish, setConfirmPausedPublish,
    isBusy: createFlow.isPending || saveFlow.isPending || publishFlow.isPending,
    isSimulating: simulateFlow.isPending,
    isRestoring: restoreVersion.isPending,
  }
}
