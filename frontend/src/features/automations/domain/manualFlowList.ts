/** Lista del menú "Iniciar automatización": orden alfabético y búsqueda por
 *  nombre. El backend devuelve los flujos por fecha de creación, y con una
 *  docena la vendedora tenía que leerlos todos para encontrar el suyo. */

// Sin tildes ni mayúsculas: en el celular nadie escribe "depilación" con tilde.
const normalize = (value: string) => value.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()

// `numeric` para que "Recordatorio 2" quede antes que "Recordatorio 10".
const collator = new Intl.Collator('es', { sensitivity: 'base', numeric: true })

export function sortAndFilterFlows<T extends { name: string }>(flows: readonly T[], query: string): T[] {
  const words = normalize(query).split(/\s+/).filter(Boolean)
  return flows
    .filter(flow => {
      const name = normalize(flow.name)
      // Cada palabra por separado: "peel hollywood" encuentra "Hollywood peel".
      return words.every(word => name.includes(word))
    })
    .sort((left, right) => collator.compare(left.name, right.name))
}
