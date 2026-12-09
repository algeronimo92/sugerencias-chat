import { Check, Copy, Download } from 'lucide-react'
import { useState } from 'react'
import { Button } from '../../../shared/ui/Button'
import { copyText } from '../../../shared/utils/clipboard'

/** Con dos o menos, un teléfono perdido puede dejar la cuenta afuera: entrar
 *  gasta un código y desactivar la verificación para rehacerla, otro. */
const LOW_RECOVERY_CODES = 2

function asTextFile(codes: string[]) {
  return [
    `Códigos de recuperación de ${window.location.hostname}`,
    'Cada código sirve una sola vez. Guárdalos donde no esté tu teléfono.',
    '',
    ...codes,
    '',
  ].join('\n')
}

/**
 * Los códigos recién generados. Se ven una sola vez, y antes solo se podían
 * copiar a mano uno por uno: quien cerraba apurado se quedaba sin ninguno.
 */
export function NewRecoveryCodes({ codes, onDone }: { codes: string[]; onDone: () => void }) {
  const [copied, setCopied] = useState(false)

  function download() {
    const url = URL.createObjectURL(new Blob([asTextFile(codes)], { type: 'text/plain;charset=utf-8' }))
    const link = document.createElement('a')
    link.href = url
    link.download = 'codigos-de-recuperacion.txt'
    link.click()
    // Soltarla en el mismo instante cancela la descarga en Safari y Firefox.
    window.setTimeout(() => URL.revokeObjectURL(url), 1_000)
  }

  return (
    <div className="space-y-3 rounded-lg border border-warning/30 bg-warning-soft p-3 dark:border-warning/40">
      <p className="text-sm font-semibold">Guarda estos códigos de recuperación ahora</p>
      <p className="text-xs text-fg-muted">Son tu entrada si pierdes el teléfono. Cada código sirve una sola vez y no se volverán a mostrar. Se cerraron las sesiones anteriores; al terminar, ingresa con tu contraseña y código.</p>
      <ul className="grid grid-cols-2 gap-1 font-mono text-xs">{codes.map(code => <li key={code}>{code}</li>)}</ul>
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="secondary" size="sm" onClick={() => { void copyText(codes.join('\n')).then(setCopied) }}>
          {copied ? <Check className="h-3.5 w-3.5" aria-hidden="true" /> : <Copy className="h-3.5 w-3.5" aria-hidden="true" />}
          {copied ? 'Copiados' : 'Copiar'}
        </Button>
        <Button type="button" variant="secondary" size="sm" onClick={download}>
          <Download className="h-3.5 w-3.5" aria-hidden="true" />
          Descargar
        </Button>
      </div>
      <Button type="button" onClick={onDone}>Ya guardé los códigos</Button>
    </div>
  )
}

/** Cuántos códigos quedan; cuando son pocos, cómo conseguir nuevos. */
export function RecoveryCodesLeft({ remaining }: { remaining: number }) {
  if (remaining > LOW_RECOVERY_CODES) {
    return <p className="text-xs text-fg-muted">Códigos de recuperación disponibles: {remaining}</p>
  }
  return (
    <p role="status" className="rounded-md border border-warning/30 bg-warning-soft px-2.5 py-2 text-xs text-fg dark:border-warning/40">
      <span className="font-semibold">{remaining === 0 ? 'No te quedan códigos de recuperación.' : remaining === 1 ? 'Te queda 1 código de recuperación.' : `Te quedan ${remaining} códigos de recuperación.`}</span>{' '}
      Para tener códigos nuevos, desactiva la verificación en dos pasos y vuelve a activarla.
    </p>
  )
}
