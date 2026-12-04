import { FLOW_TONES, flowTone, MESSAGE_ICON } from '../../domain/flowTones'
import { FLOW_NODE_VIEW } from '../../domain/flowNodeView'
import { Copy, LocateFixed } from 'lucide-react'
import { Checkbox } from '../../../../shared/ui/Checkbox'
import { Select } from '../../../../shared/ui/Input'
import { blockHelp } from '../../domain/blockHelp'
import { BlockHelpPanel, BlockHelpToggle } from './BlockHelp'
import type { MessageTemplate } from '../../../templates/types'
import type { LeadService, Tag } from '../../../catalogs/types'
import type { MediaAsset } from '../../../media/types'
import type { AppUser } from '../../../platform/types'
import { isAutomationTrigger, FlowNodeType as NodeType, RESPONSE_OVERDUE_TRIGGERS, AUTOMATION_TRIGGERS as TRIGGERS } from '../../domain/automationCatalog'
import { type ServiceHighlight } from '../ServiceHighlightNotice'
import { type AutomationRuleSummary } from '../../queries'
import type { AutomationFlowDefinition, AutomationFlowNode } from '../../types'
import { FlowNodeConnections, type FlowConnection } from './FlowNodeConnections'
import { fieldClass, conditionGroups, nodeTitle } from './flowBuilderModel'
import { ActionEditor, ConditionGroupsEditor, EntryConditionsEditor, QuestionEditor, RoundRobinEditor, WaitAnyEditor } from './FlowNodeEditors'
import type { FlowGraphEdits } from '../../hooks/useFlowGraphEdits'

interface FlowNodeInspectorProps {
  flow: AutomationFlowDefinition
  selected: AutomationFlowNode | null
  showEntryConditions: boolean
  edits: FlowGraphEdits
  highlight?: ServiceHighlight
  automationRules: ReadonlyArray<AutomationRuleSummary>
  invokableFlows: ReadonlyArray<AutomationRuleSummary>
  numbers: Map<string, number>
  activeUsers: AppUser[]
  tags: Tag[]
  leadServices: LeadService[]
  automaticTemplates: MessageTemplate[]
  mediaAssets: MediaAsset[]
  incomingConnections: FlowConnection[]
  outgoingConnections: FlowConnection[]
  helpOpen: boolean
  onToggleHelp: () => void
  goToNode: (nodeId: string) => void
}

function nodeIcon(node: AutomationFlowNode) {
  const actionType = node.type === NodeType.Action ? node.data.action?.type : undefined
  const tone = flowTone(node.type, actionType)
  const Icon = tone === 'message' ? MESSAGE_ICON : FLOW_NODE_VIEW[node.type].icon
  return <Icon className={`h-4 w-4 ${FLOW_TONES[tone].icon}`} />
}

/** Panel derecho: las condiciones de entrada o el bloque elegido. */
export function FlowNodeInspector({
  flow, selected, showEntryConditions, edits, highlight, automationRules, invokableFlows, numbers,
  activeUsers, tags, leadServices, automaticTemplates, mediaAssets, incomingConnections, outgoingConnections,
  helpOpen, onToggleHelp, goToNode,
}: FlowNodeInspectorProps) {
  const { duplicateNode, replaceNode, replaceSelectedAction, replaceActionStep, replaceConditionGroups, replaceWaitAnyConditions, replaceQuestionButtons, replaceRoundRobinOutputs, updateEntryConditions, removeEdge } = edits
  const selectedHelp = selected
    ? blockHelp(selected.type, selected.type === NodeType.Action ? selected.data.action.type : undefined)
    : []
  return <>
      {showEntryConditions ? <EntryConditionsEditor conditions={flow.conditions} updateConditions={updateEntryConditions} users={activeUsers} tags={tags} highlightService={highlight?.part === 'condition' ? highlight.service : undefined} /> : selected && <><div className="mb-4 flex items-start gap-2">{nodeIcon(selected)}<div className="min-w-0 flex-1"><p className="truncate text-xs font-semibold text-wa-text dark:text-white">{nodeTitle(selected, automationRules)}</p><p className="text-[10px] text-wa-muted">Paso #{numbers.get(selected.id)}</p></div>{selectedHelp.length > 0 && <BlockHelpToggle open={helpOpen} onToggle={onToggleHelp} controls="flow-block-help" />}<button type="button" onClick={() => goToNode(selected.id)} title="Acercar la vista a este paso" className="flex shrink-0 items-center gap-1 rounded-lg border border-wa-border px-2 py-1.5 text-[10px] font-semibold text-gray-600 hover:bg-wa-hover dark:border-wa-border-dark dark:text-gray-300 dark:hover:bg-wa-head-dark"><LocateFixed className="h-3.5 w-3.5" aria-hidden="true" />Ver</button>{selected.type !== NodeType.Trigger && <button type="button" onClick={() => duplicateNode(selected)} title="Duplicar paso (Cmd+D o Ctrl+D)" aria-label="Duplicar paso" className="flex shrink-0 items-center gap-1 rounded-lg border border-wa-border px-2 py-1.5 text-[10px] font-semibold text-gray-600 hover:bg-wa-hover dark:border-wa-border-dark dark:text-gray-300 dark:hover:bg-wa-head-dark"><Copy className="h-3.5 w-3.5" />Duplicar</button>}</div>
        {helpOpen && selectedHelp.length > 0 && <BlockHelpPanel id="flow-block-help" lines={selectedHelp} />}
        {selected.type === NodeType.Trigger && <div className="space-y-3"><label className="grid gap-1 text-[10px] text-wa-muted">Evento<Select value={selected.data.trigger_type} onChange={event => { const value = event.target.value; if (isAutomationTrigger(value)) replaceNode({ ...selected, data: { ...selected.data, trigger_type: value } }) }} className={fieldClass}>{TRIGGERS.map(item => <option key={item.value} value={item.value}>{item.label}</option>)}</Select></label>{RESPONSE_OVERDUE_TRIGGERS.has(selected.data.trigger_type) && <label className="grid gap-1 text-[10px] text-wa-muted">Minutos sin respuesta<input type="number" min={1} max={43200} value={selected.data.minutes ?? 30} onChange={event => replaceNode({ ...selected, data: { ...selected.data, minutes: Number(event.target.value) } })} className={fieldClass} /></label>}</div>}
        {selected.type === NodeType.Condition && <ConditionGroupsEditor groups={conditionGroups(selected.data, selected.id)} users={activeUsers} tags={tags} onChange={groups => replaceConditionGroups(selected, groups)} />}
        {selected.type === NodeType.WaitAny && <WaitAnyEditor conditions={selected.data.conditions} onChange={conditions => replaceWaitAnyConditions(selected, conditions)} />}
        {selected.type === NodeType.Question && <QuestionEditor
          text={selected.data.text}
          buttons={selected.data.buttons}
          timeoutSeconds={selected.data.timeout_seconds}
          updateText={text => replaceNode({ ...selected, data: { ...selected.data, text } })}
          updateTimeout={timeout_seconds => replaceNode({ ...selected, data: { ...selected.data, timeout_seconds } })}
          updateButtons={(buttons, removedIndex) => replaceQuestionButtons(selected, buttons, removedIndex)}
        />}
        {selected.type === NodeType.RoundRobin && <RoundRobinEditor
          outputs={selected.data.outputs}
          updateOutputs={(outputs, removedIndex) => replaceRoundRobinOutputs(selected, outputs, removedIndex)}
        />}
        {selected.type === NodeType.InvokeFlow && <div className="space-y-3"><label className="grid gap-1 text-[10px] text-wa-muted">Automatización que se inicia<Select value={selected.data.flow_rule_id ?? ''} onChange={event => replaceNode({ ...selected, data: { flow_rule_id: Number(event.target.value) || null } })} className={fieldClass}><option value="">Selecciona una automatización publicada</option>{invokableFlows.map(item => <option key={item.id} value={item.id}>{item.name}{item.is_active ? '' : ' (pausada)'}</option>)}</Select></label>{invokableFlows.length === 0 && <p className="text-[10px] text-amber-600">Para usar este paso, primero publica otra automatización.</p>}</div>}
        {selected.type === NodeType.End && <div className="space-y-3"><label className="grid gap-1 text-[10px] text-wa-muted">Nombre de este final<input maxLength={80} value={selected.data.label} onChange={event => replaceNode({ ...selected, data: { ...selected.data, label: event.target.value } })} className={fieldClass} /></label><label className="flex items-start gap-2 rounded-xl border border-wa-border bg-wa-hover p-3 text-[10px] text-gray-700 dark:border-wa-border-dark dark:bg-wa-head-dark dark:text-gray-200"><Checkbox checked={selected.data.close_conversation === true} onChange={event => replaceNode({ ...selected, data: { ...selected.data, close_conversation: event.target.checked } })} /><span className="text-xs font-semibold">Cerrar conversación al finalizar</span></label></div>}
        {selected.type === NodeType.Action && <ActionEditor action={selected.data.action} updateAction={replaceSelectedAction} reply={selected.data.reply} updateReply={reply => replaceActionStep(selected, selected.data.action, reply)} users={activeUsers} tags={tags} leadServices={leadServices} templates={automaticTemplates} mediaAssets={mediaAssets} highlightService={highlight?.part === 'action' ? highlight.service : undefined} />}
        <FlowNodeConnections incoming={incomingConnections} outgoing={outgoingConnections} onGo={goToNode} onRemove={removeEdge} />
      </>}
  </>
}
