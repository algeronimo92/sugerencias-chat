import { Check, ListFilter, Pencil, Plus, X } from 'lucide-react'
import { useState } from 'react'
import { Checkbox } from '../../../../shared/ui/Checkbox'
import { Select } from '../../../../shared/ui/Input'
import { CreateTemplateDialog } from '../../../templates/public/CreateTemplateDialog'
import { EditTemplateDialog } from '../../../templates/public/EditTemplateDialog'
import { ENTRY_CONDITIONS_HELP, TEXT_ACTIONS } from '../../domain/blockHelp'
import { BlockHelpPanel, BlockHelpToggle } from './BlockHelp'
import { automaticTemplatePreviewText, templateSendHint } from '../../domain/automaticTemplates'
import { templateOptions } from '../templateOptions'
import type { MessageTemplate } from '../../../templates/types'
import { conditionStageOptions, INITIAL_LEAD_STAGE, stageOptions } from '../../../leads/public/leadStageMeta'
import { useLeadStageCatalog } from '../../../leads/public/useLeadStages'
import type { Tag } from '../../../catalogs/types'
import { AttachmentPreview, MediaAssetField } from '../../../media/public/MediaAssetField'
import type { MediaAsset } from '../../../media/types'
import { TemplateReplyField } from './TemplateReplyField'
import { BusinessHoursHint } from '../../../platform/public/BusinessHoursHint'
import type { AppUser } from '../../../platform/types'
import { AutomationActionType as ActionType, AutomationRecipient, FLOW_CONDITION_LABELS as CONDITION_LABELS, FlowConditionType as ConditionType, isAutomationActionType, isFlowConditionType, MAX_ROUND_ROBIN_OUTPUTS, NO_REPLY_HELP, WAIT_ANY_CONDITION_LABELS, WaitAnyConditionKind } from '../../domain/automationCatalog'
import { isTaskPriority, isTaskType, TASK_PRIORITY_OPTIONS, TASK_TYPE_OPTIONS as TASK_TYPES } from '../../../tasks/public/taskCatalog'
import { actionNamesService, conditionsNameService } from '../../domain/serviceReferences'
import { HIGHLIGHT_RING } from '../ServiceHighlightNotice'
import type { AutomationAction, AutomationConditions, AutomationFlowConditionGroup, AutomationFlowConditionItem, AutomationFlowConditionType, QuestionButton, RoundRobinOutput, TemplateReply, WaitAnyCondition } from '../../types'
import { AutomationReactionPicker } from '../AutomationReactionPicker'
import { INBOUND_MESSAGE_TYPE_OPTIONS } from '../../domain/inboundMessageTypes'
import { actionTypeOptions } from '../actionTypeOptions'
import { fieldClass, MESSAGE_CONDITION_TYPES, REPLY_ID_MAX_LENGTH, defaultConditionValue, newConditionItem, defaultAction, withPositionalButtonIds, withPositionalOutputIds } from './flowBuilderModel'

interface ConditionGroupsEditorProps {
  groups: AutomationFlowConditionGroup[]
  users: AppUser[]
  tags: Tag[]
  onChange: (groups: AutomationFlowConditionGroup[]) => void
}

export function ConditionGroupsEditor({ groups, users, tags, onChange }: ConditionGroupsEditorProps) {
  const stageCatalog = useLeadStageCatalog()
  const totalConditions = groups.reduce((sum, group) => sum + group.conditions.length, 0)

  function updateCondition(groupId: string, conditionId: string, patch: Partial<AutomationFlowConditionItem>) {
    onChange(groups.map(group => group.id !== groupId ? group : {
      ...group,
      conditions: group.conditions.map(condition => condition.id === conditionId
        ? { ...condition, ...patch }
        : condition),
    }))
  }

  function changeConditionType(groupId: string, conditionId: string, type: AutomationFlowConditionType) {
    updateCondition(groupId, conditionId, { condition_type: type, value: defaultConditionValue(type) })
  }

  function addAnd(groupId: string) {
    if (totalConditions >= 30) return
    onChange(groups.map(group => group.id === groupId && group.conditions.length < 10
      ? { ...group, conditions: [...group.conditions, newConditionItem()] }
      : group))
  }

  function addOrGroup() {
    if (groups.length >= 10 || totalConditions >= 30) return
    onChange([...groups, {
      id: `group-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      conditions: [newConditionItem()],
    }])
  }

  function removeCondition(groupId: string, conditionId: string) {
    const next = groups.reduce<AutomationFlowConditionGroup[]>((remaining, group) => {
      const updated = group.id === groupId
        ? { ...group, conditions: group.conditions.filter(condition => condition.id !== conditionId) }
        : group
      if (updated.conditions.length > 0) remaining.push(updated)
      return remaining
    }, [])
    if (next.length) onChange(next)
  }

  return <div className="space-y-3">
    {groups.map((group, groupIndex) => <div key={group.id}>
      {groupIndex > 0 && <div className="my-2 flex items-center gap-2 text-[9px] font-bold uppercase text-amber-600"><span className="h-px flex-1 bg-amber-200 dark:bg-amber-900" />O<span className="h-px flex-1 bg-amber-200 dark:bg-amber-900" /></div>}
      <div className="space-y-2 rounded-xl border border-amber-200 bg-amber-50/50 p-2.5 dark:border-amber-900 dark:bg-amber-950/20">
        <p className="text-[9px] font-bold uppercase tracking-wide text-amber-700 dark:text-amber-300">Salida {groupIndex + 1}</p>
        {group.conditions.map((condition, conditionIndex) => <div key={condition.id} className="rounded-lg border border-wa-border bg-white p-2 dark:border-wa-border-dark dark:bg-wa-head-dark">
          {conditionIndex > 0 && <p className="mb-1 text-center text-[9px] font-bold uppercase text-wa-primary-strong">Y</p>}
          <div className="flex items-start gap-1.5">
            <div className="min-w-0 flex-1 space-y-2">
              <Select value={condition.condition_type} onChange={event => { const value = event.target.value; if (isFlowConditionType(value)) changeConditionType(group.id, condition.id, value) }} className={fieldClass}>{Object.entries(CONDITION_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</Select>
              {condition.condition_type === ConditionType.BusinessHours && <BusinessHoursHint />}
              {condition.condition_type === ConditionType.StageEquals && <Select value={String(condition.value ?? INITIAL_LEAD_STAGE)} onChange={event => updateCondition(group.id, condition.id, { value: event.target.value })} className={fieldClass}>{conditionStageOptions(stageCatalog, String(condition.value ?? INITIAL_LEAD_STAGE)).map(stage => <option key={stage.key} value={stage.key}>{stage.is_active ? stage.name : `${stage.name} (inactiva)`}</option>)}</Select>}
              {condition.condition_type === ConditionType.OriginContains && <label className="grid gap-1 text-[10px] text-wa-muted">Origen a buscar<input maxLength={120} value={String(condition.value ?? '')} onChange={event => updateCondition(group.id, condition.id, { value: event.target.value })} placeholder="Ej. Facebook" className={fieldClass} /></label>}
              {condition.condition_type === ConditionType.ServiceContains && <label className="grid gap-1 text-[10px] text-wa-muted">Servicio a buscar<input maxLength={120} value={String(condition.value ?? '')} onChange={event => updateCondition(group.id, condition.id, { value: event.target.value })} placeholder="Ej. Limpieza" className={fieldClass} /></label>}
              {MESSAGE_CONDITION_TYPES.has(condition.condition_type) && <label className="grid gap-1 text-[10px] text-wa-muted">{condition.condition_type === ConditionType.MediaAnalysisContains ? 'Texto en la descripción del archivo' : 'Contenido del mensaje'}<input maxLength={500} value={String(condition.value ?? '')} onChange={event => updateCondition(group.id, condition.id, { value: event.target.value })} placeholder={condition.condition_type === ConditionType.MediaAnalysisContains ? 'Ej. comprobante de pago' : 'Ej. Hollywood Peel'} className={fieldClass} /></label>}
              {condition.condition_type === ConditionType.ReplyIdEquals && <label className="grid gap-1 text-[10px] text-wa-muted">ID del botón u opción<input maxLength={REPLY_ID_MAX_LENGTH} value={String(condition.value ?? '')} onChange={event => updateCondition(group.id, condition.id, { value: event.target.value })} placeholder="Ej. reply_1" className={`${fieldClass} font-mono`} /><span className="text-[10px] leading-snug">El ID del botón, no el texto que ve el cliente.</span></label>}
              {condition.condition_type === ConditionType.MessageTypeEquals && <Select value={String(condition.value ?? INBOUND_MESSAGE_TYPE_OPTIONS[0].value)} onChange={event => updateCondition(group.id, condition.id, { value: event.target.value })} className={fieldClass}>{INBOUND_MESSAGE_TYPE_OPTIONS.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}</Select>}
              {condition.condition_type === ConditionType.SellerEquals && <Select value={String(condition.value ?? '')} onChange={event => updateCondition(group.id, condition.id, { value: Number(event.target.value) || null })} className={fieldClass}><option value="">Selecciona vendedor</option>{users.map(user => <option key={user.id} value={user.id}>{user.name}</option>)}</Select>}
              {condition.condition_type === ConditionType.TagPresent && <Select value={String(condition.value ?? '')} onChange={event => updateCondition(group.id, condition.id, { value: Number(event.target.value) || null })} className={fieldClass}><option value="">Selecciona etiqueta</option>{tags.map(tag => <option key={tag.id} value={tag.id}>{tag.name}</option>)}</Select>}
            </div>
            {(group.conditions.length > 1 || groups.length > 1) && <button type="button" title="Quitar condición" aria-label="Quitar condición" onClick={() => removeCondition(group.id, condition.id)} className="mt-1 rounded p-1 text-wa-muted hover:bg-red-50 hover:text-red-500 dark:hover:bg-red-950/30"><X className="h-3.5 w-3.5" /></button>}
          </div>
        </div>)}
        <button type="button" disabled={group.conditions.length >= 10 || totalConditions >= 30} onClick={() => addAnd(group.id)} className="flex w-full items-center justify-center gap-1 rounded-lg border border-dashed border-amber-300 px-2 py-1.5 text-[10px] font-semibold text-amber-700 disabled:opacity-40 dark:border-amber-800 dark:text-amber-300"><Plus className="h-3 w-3" />Agregar condición (Y)</button>
      </div>
    </div>)}
    <button type="button" disabled={groups.length >= 10 || totalConditions >= 30} onClick={addOrGroup} className="flex w-full items-center justify-center gap-1 rounded-lg border border-dashed border-wa-primary px-2 py-2 text-[10px] font-semibold text-wa-primary-strong disabled:opacity-40"><Plus className="h-3 w-3" />Agregar otra salida (O)</button>
    <div className="rounded-lg border border-red-200 bg-red-50 px-2.5 py-2 text-[10px] font-semibold text-red-600 dark:border-red-900 dark:bg-red-950/20 dark:text-red-300">Si no se cumple ninguna → «Ninguna de las condiciones»</div>
  </div>
}

function WaitDurationEditor({ seconds, onChange }: { seconds: number; onChange: (seconds: number) => void }) {
  const hours = Math.floor(seconds / 3600)
  const minutes = Math.floor((seconds % 3600) / 60)
  const secs = seconds % 60
  function commit(next: Partial<{ h: number; m: number; s: number }>) {
    const total = (next.h ?? hours) * 3600 + (next.m ?? minutes) * 60 + (next.s ?? secs)
    onChange(Math.max(1, Math.min(604800, total)))
  }
  return <div className="grid grid-cols-3 gap-2">
    <label className="grid gap-1 text-[10px] text-wa-muted">Horas<input type="number" min={0} max={168} value={hours} onChange={event => commit({ h: Number(event.target.value) || 0 })} className={fieldClass} /></label>
    <label className="grid gap-1 text-[10px] text-wa-muted">Minutos<input type="number" min={0} max={59} value={minutes} onChange={event => commit({ m: Number(event.target.value) || 0 })} className={fieldClass} /></label>
    <label className="grid gap-1 text-[10px] text-wa-muted">Segundos<input type="number" min={0} max={59} value={secs} onChange={event => commit({ s: Number(event.target.value) || 0 })} className={fieldClass} /></label>
  </div>
}

const WAIT_ANY_OPTIONAL_KINDS = [
  WaitAnyConditionKind.Message, WaitAnyConditionKind.MediaReceived,
  WaitAnyConditionKind.BusinessHours, WaitAnyConditionKind.MediaPlayed,
] as const

export function WaitAnyEditor({ conditions, onChange }: { conditions: WaitAnyCondition[]; onChange: (conditions: WaitAnyCondition[]) => void }) {
  const [menuOpen, setMenuOpen] = useState(false)
  const timer = conditions.find((c): c is Extract<WaitAnyCondition, { kind: typeof WaitAnyConditionKind.Timer }> => c.kind === WaitAnyConditionKind.Timer)
  const extra = conditions.filter(c => c.kind !== WaitAnyConditionKind.Timer)

  function toggle(kind: typeof WAIT_ANY_OPTIONAL_KINDS[number]) {
    const exists = conditions.some(c => c.kind === kind)
    onChange(exists ? conditions.filter(c => c.kind !== kind) : [...conditions, { id: kind, kind } as WaitAnyCondition])
  }

  return <div className="space-y-3">
    <div>
      <p className="mb-1 text-[10px] font-semibold text-wa-muted">Temporizador (obligatorio)</p>
      <WaitDurationEditor
        seconds={timer?.seconds ?? 1800}
        onChange={seconds => onChange(conditions.map(c => c.kind === WaitAnyConditionKind.Timer ? { ...c, seconds } : c))}
      />
    </div>
    {extra.length > 0 && <div className="space-y-1.5">
      {extra.map(condition => (
        <div key={condition.id} className="space-y-1.5">
        <div className="flex items-center justify-between rounded-lg border border-wa-border px-2.5 py-2 text-[11px] text-gray-700 dark:border-wa-border-dark dark:text-gray-300">
          <span>{WAIT_ANY_CONDITION_LABELS[condition.kind]}</span>
          <button type="button" onClick={() => toggle(condition.kind as typeof WAIT_ANY_OPTIONAL_KINDS[number])} title="Quitar condición" aria-label={`Quitar «${WAIT_ANY_CONDITION_LABELS[condition.kind]}»`} className="text-wa-muted hover:text-red-500"><X className="h-3.5 w-3.5" /></button>
        </div>
        {/* Esta rama no espera al temporizador ni a un mensaje: si al
            terminar la pausa el negocio está cerrado, el flujo sale por acá. */}
        {condition.kind === WaitAnyConditionKind.BusinessHours && <>
          <p className="text-[11px] leading-4 text-wa-muted">Tiene prioridad: si la espera termina con el negocio cerrado, la automatización sigue por esta salida aunque haya llegado un mensaje o vencido el temporizador.</p>
          <BusinessHoursHint />
        </>}
        </div>
      ))}
    </div>}
    <div className="relative">
      <button type="button" onClick={() => setMenuOpen(current => !current)} className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-dashed border-wa-border px-3 py-2 text-[11px] font-semibold text-wa-primary-strong hover:bg-wa-hover dark:border-wa-border-dark dark:hover:bg-wa-head-dark">
        <Plus className="h-3.5 w-3.5" />Agregar condición
      </button>
      {menuOpen && <div className="absolute left-0 right-0 top-full z-10 mt-1 overflow-hidden rounded-lg border border-wa-border bg-white py-1 shadow-lg dark:border-wa-border-dark dark:bg-wa-panel-dark">
        {WAIT_ANY_OPTIONAL_KINDS.map(kind => {
          const active = conditions.some(c => c.kind === kind)
          return <button key={kind} type="button" onClick={() => { toggle(kind); setMenuOpen(false) }} className="flex w-full items-center justify-between px-3 py-2 text-left text-[11px] text-gray-700 hover:bg-wa-hover dark:text-gray-300 dark:hover:bg-wa-head-dark">
            {WAIT_ANY_CONDITION_LABELS[kind]}
            {active && <Check className="h-3.5 w-3.5 text-wa-primary-strong" />}
          </button>
        })}
      </div>}
    </div>
  </div>
}

export function QuestionEditor({ text, buttons, timeoutSeconds, updateText, updateTimeout, updateButtons }: {
  text: string
  buttons: QuestionButton[]
  timeoutSeconds: number
  updateText: (text: string) => void
  updateTimeout: (seconds: number) => void
  updateButtons: (buttons: QuestionButton[], removedIndex?: number) => void
}) {
  return <div className="space-y-3">
    <label className="grid gap-1 text-[10px] text-wa-muted">Mensaje
      <textarea rows={3} value={text} onChange={event => updateText(event.target.value)} placeholder="Escribe la pregunta..." className={fieldClass} />
    </label>
    <div className="space-y-1.5">
      {buttons.map((button, index) => <div key={index} className="flex items-center gap-1.5">
        <input
          value={button.label} maxLength={20}
          onChange={event => updateButtons(withPositionalButtonIds(buttons.map((item, itemIndex) => itemIndex === index ? event.target.value : item.label)))}
          placeholder={`Botón ${index + 1}`} className={fieldClass}
        />
        <button type="button" disabled={buttons.length === 1} aria-label={`Quitar el botón ${index + 1}`} onClick={() => updateButtons(withPositionalButtonIds(buttons.filter((_, itemIndex) => itemIndex !== index).map(item => item.label)), index)} className="shrink-0 rounded-lg p-2 text-red-500 disabled:opacity-30"><X className="h-3.5 w-3.5" /></button>
      </div>)}
      <button
        type="button" disabled={buttons.length >= 3}
        onClick={() => updateButtons(withPositionalButtonIds([...buttons.map(item => item.label), '']))}
        className="flex items-center gap-1 text-[11px] font-semibold text-wa-primary-strong disabled:opacity-40"
      ><Plus className="h-3 w-3" />Agregar botón</button>
    </div>
    <div>
      <p className="mb-1 text-[10px] font-semibold text-wa-muted">Tiempo máximo para responder (obligatorio)</p>
      <WaitDurationEditor seconds={timeoutSeconds} onChange={updateTimeout} />
      <p className="mt-1 text-[10px] text-wa-muted dark:text-wa-muted-dark">{NO_REPLY_HELP}</p>
    </div>
  </div>
}

export function RoundRobinEditor({ outputs, updateOutputs }: {
  outputs: RoundRobinOutput[]
  updateOutputs: (outputs: RoundRobinOutput[], removedIndex?: number) => void
}) {
  const labels = outputs.map(output => output.label)
  return <div className="space-y-3">
    <div className="space-y-1.5">
      {outputs.map((output, index) => <div key={output.id} className="flex items-center gap-1.5">
        <span className="w-4 shrink-0 text-center text-[10px] font-bold text-teal-700 dark:text-teal-300">{index + 1}</span>
        <input
          value={output.label} maxLength={40}
          onChange={event => updateOutputs(withPositionalOutputIds(labels.map((label, labelIndex) => labelIndex === index ? event.target.value : label)))}
          placeholder={`Salida ${index + 1}`} className={fieldClass}
        />
        <button
          type="button" disabled={outputs.length <= 2} title={outputs.length <= 2 ? 'El reparto necesita al menos dos salidas' : 'Quitar salida'}
          aria-label={`Quitar la salida ${index + 1}`}
          onClick={() => updateOutputs(withPositionalOutputIds(labels.filter((_, labelIndex) => labelIndex !== index)), index)}
          className="shrink-0 rounded-lg p-2 text-red-500 disabled:opacity-30"
        ><X className="h-3.5 w-3.5" /></button>
      </div>)}
      <button
        type="button" disabled={outputs.length >= MAX_ROUND_ROBIN_OUTPUTS}
        onClick={() => updateOutputs(withPositionalOutputIds([...labels, `Salida ${labels.length + 1}`]))}
        className="flex items-center gap-1 text-[11px] font-semibold text-wa-primary-strong disabled:opacity-40"
      ><Plus className="h-3 w-3" />Agregar salida</button>
    </div>
  </div>
}

interface EntryConditionsEditorProps {
  conditions: AutomationConditions
  updateConditions: (conditions: AutomationConditions) => void
  users: AppUser[]
  tags: Tag[]
  highlightService?: string
}

export function EntryConditionsEditor({ conditions, updateConditions, users, tags, highlightService }: EntryConditionsEditorProps) {
  const stageCatalog = useLeadStageCatalog()
  const serviceHighlighted = highlightService != null && conditionsNameService(conditions, highlightService)
  const [helpOpen, setHelpOpen] = useState(false)
  return <div className="space-y-4">
    <div className="flex items-start gap-2">
      <ListFilter className="mt-0.5 h-4 w-4 shrink-0 text-wa-primary-strong" />
      <p className="min-w-0 flex-1 text-xs font-semibold text-wa-text dark:text-white">Condiciones de entrada</p>
      <BlockHelpToggle open={helpOpen} onToggle={() => setHelpOpen(current => !current)} controls="entry-conditions-help" />
    </div>
    {helpOpen && <BlockHelpPanel id="entry-conditions-help" lines={ENTRY_CONDITIONS_HELP} />}
    <label className="grid gap-1 text-[10px] text-wa-muted">Etapa
      <Select value={conditions.stage ?? ''} onChange={event => updateConditions({ ...conditions, stage: event.target.value || null })} className={fieldClass}>
        <option value="">Cualquiera</option>
        {conditionStageOptions(stageCatalog, conditions.stage).map(stage => <option key={stage.key} value={stage.key}>{stage.is_active ? stage.name : `${stage.name} (inactiva)`}</option>)}
      </Select>
    </label>
    <label className="grid gap-1 text-[10px] text-wa-muted">Origen contiene
      <input maxLength={120} value={conditions.origin_contains ?? ''} onChange={event => updateConditions({ ...conditions, origin_contains: event.target.value })} placeholder="Ej. Facebook" className={fieldClass} />
    </label>
    <label data-highlighted={serviceHighlighted || undefined} className={`grid gap-1 text-[10px] text-wa-muted ${serviceHighlighted ? HIGHLIGHT_RING : ''}`}>Servicio de interés contiene
      <input maxLength={120} value={conditions.service_contains ?? ''} onChange={event => updateConditions({ ...conditions, service_contains: event.target.value })} placeholder="Ej. Limpieza" className={fieldClass} />
      <span className="text-[10px] text-wa-muted">Se aplica si el servicio de interés del lead incluye este texto, sin importar mayúsculas.</span>
    </label>
    <label className="grid gap-1 text-[10px] text-wa-muted">Vendedor
      <Select value={conditions.seller_id ?? ''} onChange={event => updateConditions({ ...conditions, seller_id: event.target.value ? Number(event.target.value) : null })} className={fieldClass}>
        <option value="">Cualquiera</option>
        {users.map(user => <option key={user.id} value={user.id}>{user.name}</option>)}
      </Select>
    </label>
    <label className="grid gap-1 text-[10px] text-wa-muted">Etiqueta
      <Select value={conditions.tag_id ?? ''} onChange={event => updateConditions({ ...conditions, tag_id: event.target.value ? Number(event.target.value) : null })} className={fieldClass}>
        <option value="">Cualquiera</option>
        {tags.map(tag => <option key={tag.id} value={tag.id}>{tag.name}</option>)}
      </Select>
    </label>
    <div className="space-y-2 rounded-xl border border-wa-border p-3 dark:border-wa-border-dark">
      <label className="flex items-center gap-2 text-[11px] text-gray-600 dark:text-gray-300"><Checkbox checked={!!conditions.require_open_window} onChange={event => updateConditions({ ...conditions, require_open_window: event.target.checked })} />Ventana de 24 h abierta (el cliente escribió hace menos de 24 h)</label>
      <label className="flex items-center gap-2 text-[11px] text-gray-600 dark:text-gray-300"><Checkbox checked={!!conditions.business_hours_only} onChange={event => updateConditions({ ...conditions, business_hours_only: event.target.checked })} />Solo en el horario de atención</label>
      {conditions.business_hours_only && <BusinessHoursHint />}
      <label className="flex items-start gap-2 text-[11px] text-gray-600 dark:text-gray-300"><Checkbox checked={!!conditions.stop_when_team_replies} onChange={event => updateConditions({ ...conditions, stop_when_team_replies: event.target.checked })} /><span>Detener si alguien del equipo le escribe al cliente<span className="mt-0.5 block text-[10px] text-wa-muted">Los pasos que falten no se envían: la conversación ya la tomó una persona. No aplica cuando la automatización la lanzó alguien a mano.</span></span></label>
    </div>
    <label className="grid gap-1 text-[10px] text-wa-muted">No repetir para el mismo lead durante (minutos)
      <input type="number" min={1} max={43200} placeholder="Sin límite" value={conditions.cooldown_minutes ?? ''} onChange={event => updateConditions({ ...conditions, cooldown_minutes: event.target.value ? Number(event.target.value) : null })} className={fieldClass} />
      <span className="font-normal text-[10px] text-wa-muted">Evita que la automatización se repita para el mismo lead si escribe varias veces seguidas. Muy recomendable en las que empiezan con "Mensaje recibido".</span>
    </label>
    <button type="button" onClick={() => updateConditions({})} className="w-full rounded-lg border border-wa-border px-3 py-2 text-[11px] font-semibold text-wa-muted hover:bg-wa-hover dark:border-wa-border-dark dark:hover:bg-wa-head-dark">Limpiar condiciones</button>
  </div>
}

interface ActionEditorProps {
  action: AutomationAction
  updateAction: (action: AutomationAction) => void
  reply: TemplateReply | undefined
  updateReply: (reply: TemplateReply | undefined) => void
  users: Array<{ id: number; name: string }>
  tags: Array<{ id: number; name: string }>
  leadServices: Array<{ id: number; name: string }>
  templates: MessageTemplate[]
  mediaAssets: MediaAsset[]
  highlightService?: string
}

function TemplatePreview({ template }: { template: MessageTemplate }) {
  return <div className="space-y-1.5 rounded-lg border border-wa-border bg-wa-hover p-2 dark:border-wa-border-dark dark:bg-wa-head-dark">
    <p className="whitespace-pre-wrap text-[11px] text-wa-text dark:text-wa-text-dark">{automaticTemplatePreviewText(template) || <span className="italic text-wa-muted">(sin texto, solo adjuntos)</span>}</p>
    {template.attachments.length > 0 && <div className="flex flex-wrap gap-1.5">
      {template.attachments.map(attachment => <AttachmentPreview key={attachment.id} attachment={attachment} />)}
    </div>}
  </div>
}

export function ActionEditor({ action, updateAction, reply, updateReply, users, tags, leadServices, templates, mediaAssets, highlightService }: ActionEditorProps) {
  const [creatingTemplate, setCreatingTemplate] = useState(false)
  const [editingTemplate, setEditingTemplate] = useState(false)
  const stageCatalog = useLeadStageCatalog()
  const selectedTemplate = action.type === ActionType.SendTemplate
    ? templates.find(template => template.id === action.template_id) ?? null
    : null
  return <div className="space-y-3"><label className="grid gap-1 text-[10px] text-wa-muted">Acción<Select value={action.type} onChange={event => { if (isAutomationActionType(event.target.value)) updateAction(defaultAction(event.target.value)) }} className={fieldClass}>{actionTypeOptions()}</Select></label>
    {action.type === ActionType.CreateTask && <><label className="grid gap-1 text-[10px] text-wa-muted">Título<input value={action.title} onChange={event => updateAction({ ...action, title: event.target.value })} className={fieldClass} /></label><label className="grid gap-1 text-[10px] text-wa-muted">Descripción<textarea rows={2} value={action.description ?? ''} onChange={event => updateAction({ ...action, description: event.target.value })} className={fieldClass} /></label><div className="grid grid-cols-2 gap-2"><label className="grid gap-1 text-[10px] text-wa-muted">Tipo<Select value={action.task_type} onChange={event => { const value = event.target.value; if (isTaskType(value)) updateAction({ ...action, task_type: value }) }} className={fieldClass}>{TASK_TYPES.map(item => <option key={item.value} value={item.value}>{item.label}</option>)}</Select></label><label className="grid gap-1 text-[10px] text-wa-muted">Prioridad<Select value={action.priority} onChange={event => { const value = event.target.value; if (isTaskPriority(value)) updateAction({ ...action, priority: value }) }} className={fieldClass}>{TASK_PRIORITY_OPTIONS.map(item => <option key={item.value} value={item.value}>{item.label}</option>)}</Select></label><label className="grid gap-1 text-[10px] text-wa-muted">Vence en (minutos)<input type="number" min={1} max={43200} value={action.due_minutes} onChange={event => updateAction({ ...action, due_minutes: Number(event.target.value) })} className={fieldClass} /></label><label className="grid gap-1 text-[10px] text-wa-muted">Recordar antes (minutos)<input type="number" min={0} value={action.remind_minutes_before} onChange={event => updateAction({ ...action, remind_minutes_before: Number(event.target.value) })} className={fieldClass} /></label></div><label className="grid gap-1 text-[10px] text-wa-muted">Responsable<Select value={action.assigned_user_id ?? ''} onChange={event => updateAction({ ...action, assigned_user_id: Number(event.target.value) || null })} className={fieldClass}><option value="">Vendedor del lead</option>{users.map(user => <option key={user.id} value={user.id}>{user.name}</option>)}</Select></label></>}
    {action.type === ActionType.AssignSeller && <Select value={action.user_id ?? ''} onChange={event => updateAction({ ...action, user_id: Number(event.target.value) || null })} className={fieldClass}><option value="">Selecciona vendedor</option>{users.map(user => <option key={user.id} value={user.id}>{user.name}</option>)}</Select>}
    {(action.type === ActionType.AddTag || action.type === ActionType.RemoveTag) && <Select value={action.tag_id ?? ''} onChange={event => updateAction({ ...action, tag_id: Number(event.target.value) || null })} className={fieldClass}><option value="">Selecciona etiqueta</option>{tags.map(tag => <option key={tag.id} value={tag.id}>{tag.name}</option>)}</Select>}
    {action.type === ActionType.ChangeStage && <Select value={action.stage} onChange={event => updateAction({ ...action, stage: event.target.value })} className={fieldClass}>{stageOptions(stageCatalog, action.stage).map(stage => <option key={stage.key} value={stage.key} disabled={!stage.is_active}>{stage.is_active ? stage.name : `${stage.name} (inactiva)`}</option>)}</Select>}
    {action.type === ActionType.ChangeService && <div data-highlighted={(highlightService != null && actionNamesService(action, highlightService)) || undefined} className="space-y-3 data-[highlighted=true]:rounded-lg data-[highlighted=true]:bg-amber-50 data-[highlighted=true]:p-1.5 data-[highlighted=true]:ring-2 data-[highlighted=true]:ring-amber-400 dark:data-[highlighted=true]:bg-amber-950/30"><Select value={action.service ?? ''} onChange={event => updateAction({ ...action, service: event.target.value || null })} className={fieldClass}><option value="">Quitar servicio de interés</option>{action.service && !leadServices.some(service => service.name === action.service) && <option value={action.service}>{action.service} (valor actual)</option>}{leadServices.map(service => <option key={service.id} value={service.name}>{service.name}</option>)}</Select></div>}
    {action.type === ActionType.SetConversationState && <><Select value={action.state} onChange={event => updateAction({ ...action, state: event.target.value === 'open' ? 'open' : 'closed' })} className={fieldClass}><option value="open">Abrir conversación</option><option value="closed">Cerrar conversación</option></Select></>}
    {action.type === ActionType.SendAudio && <MediaAssetField mediaAssetId={action.media_asset_id} mediaAssets={mediaAssets} kind="audio" onChange={id => updateAction({ ...action, media_asset_id: id })} />}
    {action.type === ActionType.SendAttachment && <MediaAssetField mediaAssetId={action.media_asset_id} mediaAssets={mediaAssets} onChange={id => updateAction({ ...action, media_asset_id: id })} />}
    {action.type === ActionType.SendMedia && <><MediaAssetField mediaAssetId={action.media_asset_id} mediaAssets={mediaAssets} onChange={id => updateAction({ ...action, media_asset_id: id })} /><label className="grid gap-1 text-[10px] text-wa-muted">Texto que acompaña al archivo<textarea rows={4} maxLength={1024} value={action.caption} onChange={event => updateAction({ ...action, caption: event.target.value })} placeholder="Ej. Hola {{nombre}}, mira este contenido…" className={fieldClass} /></label></>}
    {action.type === ActionType.ReactToLastCustomerMessage && <AutomationReactionPicker emoji={action.emoji} onChange={emoji => updateAction({ ...action, emoji })} />}
    {action.type === ActionType.Notify && <><Select value={action.recipient} onChange={event => updateAction({ ...action, recipient: event.target.value === AutomationRecipient.Specific ? AutomationRecipient.Specific : AutomationRecipient.Seller, user_id: null })} className={fieldClass}><option value={AutomationRecipient.Seller}>Vendedor del lead</option><option value={AutomationRecipient.Specific}>Usuario específico</option></Select>{action.recipient === AutomationRecipient.Specific && <Select value={action.user_id ?? ''} onChange={event => updateAction({ ...action, user_id: Number(event.target.value) || null })} className={fieldClass}><option value="">Selecciona usuario</option>{users.map(user => <option key={user.id} value={user.id}>{user.name}</option>)}</Select>}<input value={action.title} onChange={event => updateAction({ ...action, title: event.target.value })} placeholder="Título" className={fieldClass} /><textarea rows={3} value={action.body} onChange={event => updateAction({ ...action, body: event.target.value })} placeholder="Contenido" className={fieldClass} /></>}
    {action.type === ActionType.SendMessage && <textarea rows={4} value={action.text} onChange={event => updateAction({ ...action, text: event.target.value })} placeholder="Escribe el mensaje a enviar..." className={fieldClass} />}
    {action.type === ActionType.SendTemplate && <>
      <div className="flex items-center gap-1.5">
        <Select value={action.template_id ?? ''} onChange={event => updateAction({ ...action, template_id: Number(event.target.value) || null })} className={fieldClass}><option value="">Selecciona plantilla</option>{templateOptions(templates)}</Select>
        <button type="button" onClick={() => setCreatingTemplate(true)} title="Crear plantilla nueva sin salir de la automatización" className="flex shrink-0 items-center gap-1 rounded-lg border border-wa-border px-2 py-2 text-[10px] font-semibold text-wa-muted hover:bg-wa-hover dark:border-wa-border-dark dark:hover:bg-wa-head-dark"><Plus className="h-3 w-3" />Nueva</button>
      </div>
      {selectedTemplate && <TemplatePreview template={selectedTemplate} />}
      {selectedTemplate && <button type="button" onClick={() => setEditingTemplate(true)} className="flex items-center gap-1 text-[10px] font-semibold text-wa-primary-strong hover:underline dark:text-wa-primary"><Pencil className="h-3 w-3" />Editar esta plantilla</button>}
      {action.template_id != null && !selectedTemplate
        ? <p role="alert" className="text-[10px] text-red-600">Esta plantilla ya no se puede enviar (desactivada o en revisión de Meta). Elige otra.</p>
        : <p className="text-[10px] text-wa-muted">{templateSendHint(selectedTemplate)}</p>}
      <TemplateReplyField template={selectedTemplate} reply={reply} onChange={updateReply}>
        {reply && <WaitDurationEditor seconds={reply.timeout_seconds} onChange={timeout_seconds => updateReply({ ...reply, timeout_seconds })} />}
      </TemplateReplyField>
      {editingTemplate && selectedTemplate && <EditTemplateDialog
        template={selectedTemplate}
        leadOnlyVariables
        onClose={() => setEditingTemplate(false)}
      />}
      {creatingTemplate && <CreateTemplateDialog
        onClose={() => setCreatingTemplate(false)}
        onCreated={template => { updateAction({ ...action, template_id: template.id }); setCreatingTemplate(false) }}
      />}
    </>}
    {TEXT_ACTIONS.has(action.type) && <p className="text-[10px] text-wa-muted">Variables: {'{{nombre}}'} {'{{telefono}}'} {'{{servicio}}'} {'{{vendedor}}'} {'{{fecha_actual}}'}</p>}
  </div>
}
