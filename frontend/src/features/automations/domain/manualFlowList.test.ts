import { describe, expect, it } from 'vitest'

import { sortAndFilterFlows } from './manualFlowList'

const flows = ['Recordatorio 10', 'depilación láser', 'Árnica post', 'Bienvenida', 'Recordatorio 2'].map(name => ({ name }))
const names = (query: string) => sortAndFilterFlows(flows, query).map(flow => flow.name)

describe('sortAndFilterFlows', () => {
  it('ordena alfabéticamente sin que pesen tildes, mayúsculas ni el largo de los números', () => {
    expect(names('')).toEqual(['Árnica post', 'Bienvenida', 'depilación láser', 'Recordatorio 2', 'Recordatorio 10'])
  })

  it('busca sin distinguir mayúsculas ni tildes, en ambos sentidos', () => {
    expect(names('DEPILACION')).toEqual(['depilación láser'])
    expect(names('árnica')).toEqual(['Árnica post'])
    expect(names('arnica')).toEqual(['Árnica post'])
  })

  it('acepta las palabras en cualquier orden e ignora espacios de más', () => {
    expect(names('  laser   depi ')).toEqual(['depilación láser'])
  })

  it('devuelve vacío cuando nada coincide y no altera la lista original', () => {
    expect(names('botox')).toEqual([])
    expect(flows[0].name).toBe('Recordatorio 10')
  })
})
