import { AUTOMATION_ACTION_GROUPS, AUTOMATION_ACTION_LABELS, AutomationActionType, BUTTONS_MESSAGE_LABEL, BUTTONS_MESSAGE_OPTION } from '../domain/automationCatalog'

/**
 * Las opciones del selector de acción, agrupadas.
 * Es una función y no un componente: `Select` (shared/ui) lee los `<optgroup>`
 * y `<option>` de sus hijos directos, y dentro de un componente no los ve.
 *
 * Con `withButtonsMessage` suma «Enviar mensaje con botones» justo debajo del
 * mensaje de texto: no es una acción sino el atajo al bloque Pregunta (ver
 * `BUTTONS_MESSAGE_OPTION`), así que solo la pide quien sabe convertir el paso.
 */
export function actionTypeOptions({ withButtonsMessage = false }: { withButtonsMessage?: boolean } = {}) {
  return AUTOMATION_ACTION_GROUPS.map(group => (
    <optgroup key={group.label} label={group.label}>
      {group.types.flatMap(type => {
        const option = <option key={type} value={type}>{AUTOMATION_ACTION_LABELS[type]}</option>
        // Arreglo plano y no un Fragment: `Select` solo ve hijos directos.
        return withButtonsMessage && type === AutomationActionType.SendMessage
          ? [option, <option key={BUTTONS_MESSAGE_OPTION} value={BUTTONS_MESSAGE_OPTION}>{BUTTONS_MESSAGE_LABEL}</option>]
          : [option]
      })}
    </optgroup>
  ))
}
