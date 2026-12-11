import { describe, expect, it } from 'vitest'
import { AutomationActionType, FlowNodeType } from '../../domain/automationCatalog'
import { createFlowNode, defaultAction, questionFromAction } from './flowBuilderModel'

function actionNode(action = defaultAction(AutomationActionType.CreateTask)) {
  const node = createFlowNode(FlowNodeType.Action, 'action-1', 380, 200)
  if (node.type !== FlowNodeType.Action) throw new Error('no es una acción')
  return { ...node, data: { action } }
}

describe('questionFromAction', () => {
  it('queda en el mismo lugar y con el mismo id: lo que llegaba al paso sigue llegando', () => {
    const question = questionFromAction(actionNode())
    expect(question).toMatchObject({ id: 'action-1', type: FlowNodeType.Question, position: { x: 380, y: 200 } })
    expect(question.data).toEqual({ text: '', buttons: [{ id: 'btn_1', label: '' }], timeout_seconds: 1800 })
  })

  it('el texto de un mensaje ya escrito pasa a ser la pregunta', () => {
    const question = questionFromAction(actionNode({ type: AutomationActionType.SendMessage, text: '¿Quieres agendar tu evaluación?' }))
    expect(question.data.text).toBe('¿Quieres agendar tu evaluación?')
  })
})
