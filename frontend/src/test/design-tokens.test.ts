import { readdirSync, readFileSync } from 'node:fs'
import { join, relative, resolve, sep } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * Colores del sistema visual (index.css, doc 18 §4 y §8.3; ui-ux-expert §12).
 * Un componente usa los tokens semánticos (bg-surface, text-fg-muted,
 * bg-danger-soft...), que cambian solos con el tema y con la marca del
 * negocio. Las listas KNOWN_* congelan lo que todavía no pasa por ellos y
 * solo se achican: al quitar un color crudo hay que bajar su cuenta (el test
 * exige igualdad), y un archivo nuevo no puede sumar ninguno.
 */

const src = resolve(process.cwd(), 'src')

function productionFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
    const path = join(directory, entry.name)
    if (entry.isDirectory()) return path === join(src, 'test') ? [] : productionFiles(path)
    if (!/\.(ts|tsx)$/.test(entry.name) || /\.(test|stories)\.tsx?$/.test(entry.name) || entry.name === 'schema.d.ts') return []
    return [path]
  })
}

const files = productionFiles(src).map(path => ({ path: relative(src, path).split(sep).join('/'), source: readFileSync(path, 'utf8') }))

function counts(pattern: RegExp): Record<string, number> {
  return Object.fromEntries(files
    .map(({ path, source }) => [path, source.match(pattern)?.length ?? 0] as const)
    .filter(([, total]) => total > 0)
    .sort(([a], [b]) => a.localeCompare(b)))
}

/** Líneas (archivo:línea) que cumplen todas las condiciones. */
function offenders(...patterns: RegExp[]): string[] {
  return files.flatMap(({ path, source }) => source.split('\n').flatMap((line, index) =>
    patterns.every(pattern => pattern.test(line)) ? [`${path}:${index + 1}`] : []))
}

/** Paleta cruda de Tailwind (red-700, gray-500...). Lo que queda es el tema
 *  propio del editor de flujos (categorías de nodo, no estados) y colores
 *  categóricos sin token: violeta de menciones, plantillas, documentos y
 *  audio. Un estado va con danger/warning/success/info. */
const RAW_COLOR = /(?<![\w-])(?:[a-z0-9-]+:)*!?(?:bg|text|border(?:-[trblxyse])?|ring|divide|outline|fill|stroke|decoration|caret|accent|from|via|to|placeholder)-(?:slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)-\d{2,3}(?![\w-])/g
const KNOWN_RAW_COLORS: Record<string, number> = {
  'features/appointments/components/AppointmentHistoryList.tsx': 1,
  'features/automations/components/AutomationReactionPicker.tsx': 5,
  'features/automations/components/AutomationsPage.tsx': 4,
  'features/automations/components/flow/FeedbackBar.tsx': 11,
  'features/automations/components/flow/FlowCanvas.tsx': 78,
  'features/automations/components/flow/FlowEditorDialogs.tsx': 2,
  'features/automations/components/flow/FlowNodeConnections.tsx': 1,
  'features/automations/components/flow/FlowNodeEditors.tsx': 33,
  'features/automations/components/flow/FlowNodeInspector.tsx': 1,
  'features/automations/components/flow/FlowSimulationDialog.tsx': 8,
  'features/automations/components/flow/FlowStatusPill.tsx': 16,
  'features/automations/components/flow/TemplateReplyField.tsx': 6,
  'features/automations/domain/flowTones.ts': 26,
  'features/chats/components/AttachMenu.tsx': 3,
  'features/chats/components/AudioSuggestionDialog.tsx': 2,
  'features/chats/components/ChatWorkspaceParts.tsx': 10,
  'features/chats/components/InternalNoteCard.tsx': 4,
  'features/chats/components/InternalNoteComposer.tsx': 10,
  'features/chats/components/MessageBody.tsx': 2,
  'features/chats/components/TemplateSendBubbles.tsx': 1,
  'features/chats/components/TemplateSendSequence.tsx': 2,
  'features/issue-reports/constants.ts': 4,
  'features/leads/components/kanban/BoardColumn.tsx': 4,
  'features/leads/components/kanban/LeadRow.tsx': 4,
  'features/media/components/AssetPreview.tsx': 4,
  'features/media/components/MediaLibraryPage.tsx': 4,
  'features/notifications/components/NotificationList.tsx': 1,
  'features/notifications/components/NotificationRow.tsx': 5,
  'features/platform/components/panel/BusinessDirectory.tsx': 1,
  'features/platform/components/panel/PanelUi.tsx': 3,
  'features/platform/components/panel/sections/BusinessDomains.tsx': 1,
  'features/platform/components/panel/sections/BusinessOverview.tsx': 1,
  'features/templates/components/TemplatePicker.tsx': 5,
  'shared/ui/ImageDrawDialog.tsx': 1,
}

/** Hex sueltos en una clase. Avatar tiene sus ocho pares de tono validados a
 *  4,5:1 en los dos modos (doc 18 §4.2). */
const ARBITRARY_HEX = /-\[#[0-9a-fA-F]{3,8}\]/g
const KNOWN_ARBITRARY_HEX: Record<string, number> = {
  'shared/ui/Avatar.tsx': 32,
}

/** bg-white sin variante: el panel es bg-surface. Quedan los que tienen que
 *  ser blancos en los dos temas: el QR del 2FA, las perillas de los
 *  interruptores, el minimapa del editor y el fondo de los logos. */
const BG_WHITE = /(?<![\w:-])bg-white(?![\w/-])/g
const KNOWN_BG_WHITE: Record<string, number> = {
  'features/auth/components/AccountSecurityDialog.tsx': 1,
  'features/automations/components/AutomationsPage.tsx': 1,
  'features/automations/components/flow/FlowCanvas.tsx': 1,
  'features/dashboard/components/HoursHeatmap.tsx': 1,
  'features/leads/components/AppointmentStageSwitch.tsx': 1,
  'features/platform/components/panel/sections/BusinessBranding.tsx': 1,
  'features/platform/components/UserCallsSwitch.tsx': 1,
  'features/templates/components/TemplateListRow.tsx': 1,
  'shared/ui/BrandLogo.tsx': 1,
}

describe('tokens de color', () => {
  it('freezes the raw Tailwind palette: states use danger, warning, success or info', () => {
    expect(counts(RAW_COLOR)).toEqual(KNOWN_RAW_COLORS)
  })

  it('freezes arbitrary hex colors in classes', () => {
    expect(counts(ARBITRARY_HEX)).toEqual(KNOWN_ARBITRARY_HEX)
  })

  it('freezes bg-white: a panel is bg-surface', () => {
    expect(counts(BG_WHITE)).toEqual(KNOWN_BG_WHITE)
  })

  it('has no wa-* aliases left: the bridge was removed from index.css', () => {
    expect(offenders(/(?<![\w-])(?:[a-z0-9-]+:)*!?(?:bg|text|border|ring|divide|fill|stroke|outline|placeholder)-wa-[a-z]/)).toEqual([])
  })

  it('has no text under 12 px', () => {
    expect(offenders(/text-\[(?:\d|1[01])(?:\.\d+)?px\]/)).toEqual([])
  })

  it('puts white text on accent-fill, not on the decorative accent (3:1)', () => {
    // --accent es el verde decorativo: con texto blanco da 3,0:1. El relleno
    // de una acción es bg-accent-fill con text-on-accent (4,9:1).
    expect(offenders(/(?<![\w:-])!?bg-accent(?![\w/-])/, /(?<![\w:-])!?text-white(?![\w/-])/)).toEqual([])
  })
})
