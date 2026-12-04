import { Beaker, Braces, History, LayoutGrid, ListFilter, Loader2, Play, Redo2, Save, Undo2, Upload, X } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'
import { useActivityHold } from '../../../shared/activity'
import { extractErrorMessage, extractErrorTarget } from '../../../shared/utils/errors'
import { FlowPaletteButton } from './flow/FlowPaletteButton'
import { FlowJsonDialog, FlowVersionsDialog, UnsavedChangesDialog } from './flow/FlowEditorDialogs'
import { useTemplates } from '../../templates/public/useTemplates'
import { isAutomaticTemplate } from '../domain/automaticTemplates'
import { useTags } from '../../catalogs/public/useTags'
import { useLeadServices } from '../../catalogs/public/useLeadServices'
import { useMediaLibrary } from '../../media/public/queries'
import type { FlowStarter } from '../domain/flowRecipes'
import { useUsers } from '../../platform/public/useUsers'
import { useFlowEditor } from '../hooks/useFlowEditor'
import { flowServiceReferences, flowServiceSummary, onlyPart } from '../domain/serviceReferences'
import { ServiceHighlightNotice, type ServiceHighlight } from './ServiceHighlightNotice'
import { useFlowHistory } from '../hooks/useFlowHistory'
import { useAutomationRuleSummaries, useFlowVersions, type AutomationRuleSummary } from '../queries'
import type { AutomationFlowDefinition, AutomationFlowEdge, AutomationFlowNodeType, AutomationRule } from '../types'
import { areFlowDefinitionsEqual } from '../utils/automationFlow'
import { FlowCanvas } from './flow/FlowCanvas'
import { type FlowConnection } from './flow/FlowNodeConnections'
import { FLOW_PALETTE } from './flow/flowPalette'
import { placeNewNode } from '../domain/flowPlacement'
import { FlowNodeSearch } from './flow/FlowNodeSearch'
import { FeedbackBar } from './flow/FeedbackBar'
import { FlowStatusPill } from './flow/FlowStatusPill'
import { PublishPausedDialog } from './flow/PublishPausedDialog'
import { searchableText } from '../domain/flowNodeSearch'
import { numberFlowNodes, reachableFromTrigger } from '../domain/flowNumbering'
import { FlowSimulationDialog } from './flow/FlowSimulationDialog'
import { ImportFlowJsonDialog } from './ImportFlowJsonDialog'
import { initialFlow, isFlowDefinition, nodeTitle, outputHandleLabel, withDefaultConditions } from './flow/flowBuilderModel'
import { FlowNodeInspector } from './flow/FlowNodeInspector'
import { useFlowGraphEdits } from '../hooks/useFlowGraphEdits'
import { useFlowPersistence } from '../hooks/useFlowPersistence'

interface VisualFlowBuilderProps {
  rule?: AutomationRule
  /** Llegada desde Catálogos: el servicio que hay que cambiar o quitar. */
  highlight?: ServiceHighlight
  /** Bloque al que abrir el flujo (p. ej. "Ver en el flujo" del historial). */
  initialBlock?: string
  /** Punto de partida de un flujo nuevo (una receta). No se guarda nada
   *  hasta que la persona guarda: es solo lo que ve al abrir el editor. */
  starter?: FlowStarter
  onClose: () => void
}

// Referencia fija para el "sin datos": un `[]` nuevo por render invalidaría
// los memos del lienzo en cada render del constructor.
const EMPTY_RULES: AutomationRuleSummary[] = []

export function VisualFlowBuilder({ rule, highlight, initialBlock, starter, onClose }: VisualFlowBuilderProps) {
  const { data: automationRules = EMPTY_RULES } = useAutomationRuleSummaries()
  const { data: users = [] } = useUsers(true)
  const { data: tags = [] } = useTags()
  const { data: leadServices = [] } = useLeadServices()
  const { data: templates = [] } = useTemplates(true)
  const { data: mediaAssets = [] } = useMediaLibrary()
  const initialDefinition = (() => {
    const definition = rule?.flow_definition
    return isFlowDefinition(definition) && definition.nodes.length ? withDefaultConditions(definition) : null
  })()
  const initialPublishedDefinition = rule?.published_flow_definition
    ? withDefaultConditions(rule.published_flow_definition)
    : null
  const {
    value: flow,
    commit: setFlow,
    sync: syncFlow,
    undo,
    redo,
    canUndo,
    canRedo,
  } = useFlowHistory<AutomationFlowDefinition>(() => {
    const definition = rule?.flow_definition
    return isFlowDefinition(definition) && definition.nodes.length
      ? withDefaultConditions(definition)
      : starter?.definition ?? initialFlow()
  })
  // Desde Catálogos se abre en lo que nombra al servicio: las condiciones de
  // entrada o el primer bloque que lo cambia, no en el disparador.
  const initialReferences = highlight ? onlyPart(flowServiceReferences(flow, highlight.service), highlight.part) : null
  // Desde el historial: el bloque de ese paso, si todavía está en el flujo.
  const openAtBlock = initialBlock && flow.nodes.some(node => node.id === initialBlock) ? initialBlock : null
  const [editor, dispatch] = useFlowEditor(
    rule, initialDefinition, initialPublishedDefinition,
    openAtBlock ?? initialReferences?.nodeIds[0] ?? flow.nodes[0]?.id ?? null,
    initialReferences?.entryConditions ?? false,
    starter?.name,
  )
  const serviceReferences = useMemo(() => highlight ? onlyPart(flowServiceReferences(flow, highlight.service), highlight.part) : null, [flow, highlight])
  const flaggedNodeIds = useMemo(() => new Set(serviceReferences?.nodeIds ?? []), [serviceReferences])
  // Desde Catálogos la vista arranca acercada al bloque marcado; después, cada
  // "ir a" (aviso o conexiones) la vuelve a acercar.
  const [focus, setFocus] = useState(() => openAtBlock
    ? { ids: [openAtBlock], key: 1 }
    : initialReferences?.nodeIds.length ? { ids: initialReferences.nodeIds, key: 1 } : null)
  const missingBlockWarned = useRef(false)
  useEffect(() => {
    if (!initialBlock || openAtBlock || missingBlockWarned.current) return
    missingBlockWarned.current = true
    toast.info('Ese paso ya no está en la automatización: se borró después de esa ejecución.')
  }, [initialBlock, openAtBlock])
  // Los errores del servidor pueden decir de qué bloque son (`target`): ese
  // bloque queda elegido y el lienzo lo acerca, así no hay que buscarlo a ojo.
  const failWith = useCallback((reason: unknown) => {
    const target = extractErrorTarget(reason)
    const known = target && flow.nodes.some(node => node.id === target) ? target : null
    dispatch({ type: 'fail', message: extractErrorMessage(reason), target: known })
    if (known) setFocus(current => ({ ids: [known], key: (current?.key ?? 0) + 1 }))
  }, [dispatch, flow.nodes])
  const goToNode = useCallback((nodeId: string) => {
    dispatch({ type: 'select', nodeId })
    setFocus(current => ({ ids: [nodeId], key: (current?.key ?? 0) + 1 }))
  }, [dispatch])
  const {
    ruleId, savedDefinition, savedName, publishedDefinition, name, maxPerHour,
    selectedId, showEntryConditions, error, errorTarget, notice, jsonViewTab, jsonCopied, publishedVersion,
  } = editor
  const { simulation: simulationOpen, versions: versionsOpen, jsonView: jsonViewOpen, importJson: importJsonOpen, exitConfirmation: exitConfirmationOpen } = editor.openDialogs
  const { data: versions = [], isLoading: versionsLoading } = useFlowVersions(versionsOpen ? ruleId : null)
  const selected = flow.nodes.find(node => node.id === selectedId) ?? null
  // Queda abierto al pasar de un bloque a otro: quien lo abrió está
  // aprendiendo y quiere ver la explicación de cada bloque que toca.
  const [helpOpen, setHelpOpen] = useState(false)
  const numbers = useMemo(() => numberFlowNodes(flow), [flow])
  // Bloques a los que no llega ningún camino desde el disparador: nunca se
  // ejecutan y no dejan publicar. Se marcan en el lienzo mientras se arma.
  const looseIds = useMemo(() => {
    const reachable = reachableFromTrigger(flow)
    return new Set(flow.nodes.filter(node => !reachable.has(node.id)).map(node => node.id))
  }, [flow])
  const searchItems = useMemo(() => flow.nodes.map(node => ({
    id: node.id, number: numbers.get(node.id), title: nodeTitle(node, automationRules), text: searchableText(node.data),
  })), [flow.nodes, numbers, automationRules])
  const connection = (edge: AutomationFlowEdge, nodeId: string): FlowConnection => {
    const node = flow.nodes.find(item => item.id === nodeId)
    const source = flow.nodes.find(item => item.id === edge.source)
    return {
      edgeId: edge.id, nodeId, number: numbers.get(nodeId),
      title: node ? nodeTitle(node, automationRules) : 'Paso borrado',
      handle: source ? outputHandleLabel(source, edge.source_handle) : edge.source_handle,
    }
  }
  const incomingConnections = selected ? flow.edges.filter(edge => edge.target === selected.id).map(edge => connection(edge, edge.source)) : []
  const outgoingConnections = selected ? flow.edges.filter(edge => edge.source === selected.id).map(edge => connection(edge, edge.target)) : []
  const activeUsers = users.filter(user => user.is_active)
  const invokableFlows = automationRules.filter(item => (
    item.id !== ruleId
    && item.published
  ))
  const automaticTemplates = useMemo(() => templates.filter(isAutomaticTemplate), [templates])
  const hasUnpublishedChanges = publishedDefinition == null || !areFlowDefinitionsEqual(flow, publishedDefinition)
  // Del listado (se refresca solo), no de la regla con la que se abrió el editor.
  const isActive = automationRules.find(item => item.id === ruleId)?.is_active ?? rule?.is_active ?? false
  const hasUnsavedChanges = savedDefinition == null
    || name !== savedName
    || !areFlowDefinitionsEqual(flow, savedDefinition)
  // Con cambios sin guardar la app no se recarga sola para actualizarse
  // (ver app/pwaUpdateGuard.ts); el beforeunload de abajo cubre el F5 manual.
  useActivityHold('flow-editor', hasUnsavedChanges)
  const entryConditionCount = Object.values(flow.conditions).filter(value => (
    typeof value === 'boolean' ? value : value !== null && value !== undefined && value !== ''
  )).length

  const edits = useFlowGraphEdits({
    flow, setFlow, dispatch, selected, automaticTemplates,
    history: { undo, redo, canUndo, canRedo },
  })
  const { addNode, removeNodes, moveNodes, connectNodes, removeEdge, autoLayout } = edits


  useEffect(() => {
    if (!hasUnsavedChanges) return
    function warnBeforeUnload(event: BeforeUnloadEvent) {
      event.preventDefault()
      event.returnValue = ''
    }
    window.addEventListener('beforeunload', warnBeforeUnload)
    return () => window.removeEventListener('beforeunload', warnBeforeUnload)
  }, [hasUnsavedChanges])

  // Clic en la barra lateral: el bloque va después del elegido y, si su única
  // salida está libre, nace conectado (domain/flowPlacement). La vista va a él.
  function addFromPalette(type: AutomationFlowNodeType) {
    const placement = placeNewNode(flow.nodes, flow.edges, selectedId)
    const id = addNode(type, placement.position, placement.from)
    if (id) goToNode(id)
  }

  const {
    persistDraft, importFlowJson, commitMaxPerHour, restore, requestPublish, publish, simulate,
    requestClose, saveAndClose, confirmPausedPublish, setConfirmPausedPublish, isBusy, isSimulating, isRestoring,
  } = useFlowPersistence({
    rule, flow, editor, dispatch, setFlow, syncFlow, failWith, isActive, hasUnsavedChanges, onClose,
  })


  return <div data-flow-builder className="fixed inset-0 z-[60] flex flex-col bg-wa-field dark:bg-flow-canvas-dark">
    <header className="flex flex-wrap items-center gap-3 border-b border-wa-border bg-white px-4 py-3 dark:border-flow-border-dark dark:bg-flow-panel-dark">
      <button type="button" onClick={requestClose} aria-label="Cerrar el editor" className="rounded-lg p-2 text-wa-muted hover:bg-wa-field dark:hover:bg-white/10"><X className="h-5 w-5" /></button>
      <div className="min-w-[220px] flex-1"><input value={name} maxLength={120} onChange={event => dispatch({ type: 'rename', name: event.target.value })} className="w-full max-w-md border-0 bg-transparent text-base font-semibold text-wa-text outline-none dark:text-white" /><p className="mt-0.5 flex flex-wrap items-center gap-2 text-[11px] text-wa-muted dark:text-wa-muted-dark">{ruleId ? `Automatización #${ruleId}` : 'Automatización nueva'}<FlowStatusPill publishedVersion={publishedVersion} hasUnpublishedChanges={hasUnpublishedChanges} isActive={isActive} /></p></div>
      <div className="flex items-center overflow-hidden rounded-lg border border-wa-border dark:border-white/10 dark:bg-white/5" role="group" aria-label="Deshacer y rehacer">
        <button type="button" disabled={!canUndo} onClick={undo} title="Deshacer (Cmd+Z o Ctrl+Z)" aria-label="Deshacer" className="border-r border-wa-border p-2 text-gray-600 hover:bg-wa-field disabled:cursor-not-allowed disabled:opacity-30 dark:border-white/10 dark:text-gray-300 dark:hover:bg-white/10"><Undo2 className="h-4 w-4" /></button>
        <button type="button" disabled={!canRedo} onClick={redo} title="Rehacer (Cmd+Shift+Z o Ctrl+Y)" aria-label="Rehacer" className="p-2 text-gray-600 hover:bg-wa-field disabled:cursor-not-allowed disabled:opacity-30 dark:text-gray-300 dark:hover:bg-white/10"><Redo2 className="h-4 w-4" /></button>
      </div>
      <button type="button" onClick={() => dispatch({ type: 'toggleEntryConditions' })} className={`flex items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-semibold ${showEntryConditions ? 'border-wa-primary/40 bg-wa-primary/10 text-wa-primary-strong dark:border-emerald-700/50 dark:bg-emerald-950/20 dark:text-emerald-300' : 'border-wa-border text-gray-600 dark:border-white/10 dark:bg-white/5 dark:text-gray-300'}`}><ListFilter className="h-4 w-4" />Condiciones de entrada{entryConditionCount > 0 && <span className="rounded-full bg-wa-primary px-1.5 py-0.5 text-[9px] text-white">{entryConditionCount}</span>}</button>
      <label title={ruleId == null ? 'Guarda el borrador primero' : 'Cuántos leads pueden entrar a la automatización por hora. Los que pasen el límite entran más tarde. Vacío = sin límite.'} className="flex items-center gap-1.5 rounded-lg border border-wa-border px-3 py-2 text-xs font-semibold text-gray-600 dark:border-white/10 dark:bg-white/5 dark:text-gray-300">Máximo por hora<input type="number" min={1} max={1000} disabled={ruleId == null} placeholder="∞" value={maxPerHour ?? ''} onChange={event => dispatch({ type: 'maxPerHourChanged', value: event.target.value ? Number(event.target.value) : null })} onBlur={event => commitMaxPerHour(event.target.value ? Number(event.target.value) : null)} className="w-16 rounded border border-wa-border bg-white px-1.5 py-1 text-xs disabled:opacity-40 dark:border-white/10 dark:bg-white/10 dark:text-white" /></label>
      <button type="button" onClick={autoLayout} title="Acomoda los pasos en columnas según la ruta" className="flex items-center gap-1.5 rounded-lg border border-wa-border px-3 py-2 text-xs font-semibold text-gray-600 dark:border-white/10 dark:bg-white/5 dark:text-gray-300"><LayoutGrid className="h-4 w-4" />Ordenar</button>
      <button type="button" disabled={ruleId == null} title={ruleId == null ? 'Guarda el borrador primero' : 'Ver versiones publicadas'} onClick={() => dispatch({ type: 'openDialog', dialog: 'versions' })} className="flex items-center gap-1.5 rounded-lg border border-wa-border px-3 py-2 text-xs font-semibold text-gray-600 disabled:opacity-40 dark:border-white/10 dark:bg-white/5 dark:text-gray-300"><History className="h-4 w-4" />Versiones</button>
      <button type="button" onClick={() => dispatch({ type: 'openDialog', dialog: 'simulation' })} title="Mira qué ruta seguiría un lead, sin enviarle nada" className="flex items-center gap-1.5 rounded-lg border border-wa-border px-3 py-2 text-xs font-semibold text-gray-600 dark:border-white/10 dark:bg-white/5 dark:text-gray-300"><Beaker className="h-4 w-4" />Probar</button>
      <div className="flex items-center overflow-hidden rounded-lg border border-wa-border dark:border-white/10 dark:bg-white/5" role="group" aria-label="JSON de la automatización">
        <button type="button" title="Ver la automatización en formato JSON (avanzado)" aria-label="Ver la automatización en formato JSON" onClick={() => dispatch({ type: 'openDialog', dialog: 'jsonView' })} className="border-r border-wa-border p-2 text-gray-600 hover:bg-wa-field dark:border-white/10 dark:text-gray-300 dark:hover:bg-white/10"><Braces className="h-4 w-4" /></button>
        <button type="button" title="Importar un JSON y reemplazar toda la automatización (avanzado)" aria-label="Importar un JSON y reemplazar la automatización" onClick={() => dispatch({ type: 'openDialog', dialog: 'importJson' })} className="p-2 text-gray-600 hover:bg-wa-field dark:text-gray-300 dark:hover:bg-white/10"><Upload className="h-4 w-4" /></button>
      </div>
      <button type="button" disabled={isBusy} onClick={() => void persistDraft()} className="flex items-center gap-1.5 rounded-lg border border-wa-border px-3 py-2 text-xs font-semibold text-gray-600 disabled:opacity-40 dark:border-white/10 dark:bg-white/5 dark:text-gray-300"><Save className="h-4 w-4" />Guardar borrador</button>
      <button type="button" disabled={isBusy || !hasUnpublishedChanges} title={!hasUnpublishedChanges ? 'No hay cambios para publicar' : 'Publicar: los leads que entren desde ahora usarán esta versión'} onClick={requestPublish} className="flex items-center gap-1.5 rounded-lg bg-wa-primary px-3 py-2 text-xs font-semibold text-white disabled:cursor-not-allowed disabled:opacity-40">{isBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4" />}Publicar</button>
    </header>

    {highlight && serviceReferences && <div className="border-b border-wa-border px-4 py-2 dark:border-flow-border-dark"><ServiceHighlightNotice highlight={highlight} where={flowServiceSummary(serviceReferences)} doneHint="Publica la automatización (la versión publicada todavía lo usa)">
      {serviceReferences.nodeIds.map(nodeId => <button key={nodeId} type="button" onClick={() => goToNode(nodeId)} className="rounded-md border border-amber-300 bg-white/70 px-2 py-0.5 font-semibold hover:bg-white dark:border-amber-800 dark:bg-amber-950/60">Ver paso #{numbers.get(nodeId)}</button>)}
    </ServiceHighlightNotice></div>}
    {(error || notice) && <FeedbackBar error={error} notice={notice} blockNumber={errorTarget ? numbers.get(errorTarget) : undefined} onGoToBlock={errorTarget ? () => goToNode(errorTarget) : undefined} />}

    <div className="flex min-h-0 flex-1">
      <aside className="w-56 shrink-0 overflow-y-auto border-r border-wa-border bg-white p-3 dark:border-flow-border-dark dark:bg-flow-panel-dark">
        <p className="mb-2 text-[10px] font-bold uppercase tracking-wider text-wa-muted dark:text-wa-muted-dark">Agregar paso</p>
        {FLOW_PALETTE.map(item => <FlowPaletteButton key={item.type} item={item} onAdd={addFromPalette} />)}
      </aside>

      <main className="relative min-w-0 flex-1 bg-wa-field dark:bg-flow-canvas-dark">
        <FlowNodeSearch items={searchItems} onGo={goToNode} />
        <FlowCanvas
          flow={flow}
          templates={automaticTemplates}
          mediaAssets={mediaAssets}
          flowRules={automationRules}
          tags={tags}
          users={users}
          selectedId={selectedId}
          flaggedIds={flaggedNodeIds}
          numbers={numbers}
          looseIds={looseIds}
          focus={focus}
          onSelect={id => dispatch({ type: 'select', nodeId: id })}
          onMoveNodes={moveNodes}
          onDeleteNodes={removeNodes}
          onConnect={connectNodes}
          onDeleteEdge={removeEdge}
          onDropNewNode={addNode}
        />
      </main>

      {(showEntryConditions || selected) && <aside className="w-80 shrink-0 overflow-y-auto border-l border-wa-border bg-white p-4 dark:border-wa-border-dark dark:bg-wa-panel-dark">
        <FlowNodeInspector
          flow={flow}
          selected={selected}
          showEntryConditions={showEntryConditions}
          edits={edits}
          highlight={highlight}
          automationRules={automationRules}
          invokableFlows={invokableFlows}
          numbers={numbers}
          activeUsers={activeUsers}
          tags={tags}
          leadServices={leadServices}
          automaticTemplates={automaticTemplates}
          mediaAssets={mediaAssets}
          incomingConnections={incomingConnections}
          outgoingConnections={outgoingConnections}
          helpOpen={helpOpen}
          onToggleHelp={() => setHelpOpen(current => !current)}
          goToNode={goToNode}
        />
      </aside>}
    </div>

    <PublishPausedDialog open={confirmPausedPublish} onResume={() => void publish(true, true)} onKeepPaused={() => void publish(false, true)} onCancel={() => setConfirmPausedPublish(false)} />
    {simulationOpen && <FlowSimulationDialog isSimulating={isSimulating} onSimulate={simulate} onClose={() => dispatch({ type: 'closeDialog', dialog: 'simulation' })} numbers={numbers} onGoToNode={nodeId => { dispatch({ type: 'closeDialog', dialog: 'simulation' }); goToNode(nodeId) }} />}
    {versionsOpen && <FlowVersionsDialog
      versions={versions}
      loading={versionsLoading}
      restoring={isRestoring}
      onRestore={version => void restore(version)}
      onClose={() => dispatch({ type: 'closeDialog', dialog: 'versions' })}
    />}
    {jsonViewOpen && <FlowJsonDialog
      tab={jsonViewTab}
      onTabChange={tab => dispatch({ type: 'jsonTabChanged', tab })}
      draft={flow}
      published={publishedDefinition ?? null}
      publishedVersion={rule?.flow_version}
      copied={jsonCopied}
      onCopy={text => {
        void navigator.clipboard.writeText(text)
        dispatch({ type: 'jsonCopied', copied: true })
        window.setTimeout(() => dispatch({ type: 'jsonCopied', copied: false }), 1500)
      }}
      onClose={() => dispatch({ type: 'closeDialog', dialog: 'jsonView' })}
    />}
    {importJsonOpen && <ImportFlowJsonDialog
      title="Reemplazar automatización con JSON"
      description="Pega el JSON de una automatización o sube un archivo .json. Se guarda de inmediato como el borrador de esta automatización."
      confirmLabel="Reemplazar automatización"
      destructiveNotice="Esto reemplaza todos los pasos y conexiones de la automatización por los del JSON. La versión publicada no cambia hasta que publiques."
      onClose={() => dispatch({ type: 'closeDialog', dialog: 'importJson' })}
      onImport={importFlowJson}
    />}
    {exitConfirmationOpen && <UnsavedChangesDialog
      busy={isBusy}
      onKeepEditing={() => dispatch({ type: 'closeDialog', dialog: 'exitConfirmation' })}
      onDiscard={onClose}
      onSave={() => void saveAndClose()}
    />}
  </div>
}
