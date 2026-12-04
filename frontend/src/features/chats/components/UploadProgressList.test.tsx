import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import { UploadProgressList } from './UploadProgressList'

describe('UploadProgressList', () => {
  it('no ocupa lugar si no hay nada subiendo', () => {
    const { container } = render(<UploadProgressList uploads={[]} />)

    expect(container).toBeEmptyDOMElement()
  })

  it('muestra cada archivo con su avance, en espera y procesando', () => {
    render(<UploadProgressList uploads={[
      { id: 'a', name: 'video.mp4', fraction: 0.456 },
      { id: 'b', name: 'foto.jpg', fraction: 0 },
      { id: 'c', name: 'otro.mp4', fraction: 1 },
    ]} />)

    expect(screen.getByRole('progressbar', { name: 'Subiendo video.mp4' })).toHaveAttribute('aria-valuenow', '46')
    expect(screen.getByText('46 %')).toBeInTheDocument()
    expect(screen.getByText('En espera')).toBeInTheDocument()
    expect(screen.getByText('Procesando…')).toBeInTheDocument()
  })
})
