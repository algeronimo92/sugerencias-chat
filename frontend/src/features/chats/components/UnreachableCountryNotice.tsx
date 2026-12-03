import { Ban } from 'lucide-react'

/**
 * Aviso sobre la caja de texto cuando Meta rechaza los mensajes por el país
 * del cliente (Brasil, Indonesia). Reemplaza al de la ventana de 24 h: con el
 * país bloqueado, el plazo para responder no cambia nada. Antes solo quedaba
 * "No entregado" en cada burbuja con un motivo en inglés, y la vendedora
 * seguía escribiendo.
 */
export function UnreachableCountryNotice({ botPaused }: { botPaused: boolean }) {
  return (
    <div
      role="status"
      className="flex gap-2 border-t border-red-200 bg-red-50 px-3 py-2.5 text-xs text-red-800 dark:border-red-900 dark:bg-red-950/30 dark:text-red-300"
    >
      <Ban aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0" />
      <div>
        <p className="font-semibold">WhatsApp no deja escribirle a este cliente</p>
        <p className="mt-0.5 text-[11px] opacity-80">
          Meta rechaza los mensajes a números de su país: a Brasil e Indonesia solo puede escribirles una empresa
          registrada allá. Lo que envíes no le va a llegar, aunque sí pueda escribirte a ti.
          {botPaused ? ' El bot de este chat quedó pausado.' : ''} Contáctalo por otro medio.
        </p>
      </div>
    </div>
  )
}
