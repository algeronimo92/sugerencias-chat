import { Loader2, Mic, X } from 'lucide-react'
import { useState } from 'react'
import { DialogPrimitive as Dialog, dialogContentPositionClass, dialogOverlayClass } from '../../../shared/ui/Dialog'
import { AudioPlayer } from '../../../shared/ui/MediaPlayer'
import { extractErrorMessage } from '../../../shared/utils/errors'
import { useOutboundMessage } from '../hooks/useOutboundMessage'
import { useGenerateSpeech, useTtsStatus } from '../../ai/public/useTts'
import { useMe } from '../../../shared/auth'
import { can } from '../../../shared/permissions'
import { IntegrationNotice } from '../../../shared/ui/IntegrationNotice'

interface Props {
  chatId: string
  initialText: string
  onClose: () => void
}

export function AudioSuggestionDialog({ chatId, initialText, onClose }: Props) {
  const [text, setText] = useState(initialText)
  const [audio, setAudio] = useState<{ contentType: string; dataBase64: string } | null>(null)
  const [error, setError] = useState<string | null>(null)

  const { mutate: generateSpeech, isPending: isGenerating } = useGenerateSpeech()
  const { data: tts } = useTtsStatus()
  const { data: me } = useMe()
  const ttsReady = tts?.configured !== false
  const { mutate: sendAudio, isPending: isSending } = useOutboundMessage(chatId)

  function handleTextChange(value: string) {
    setText(value)
    // El audio ya generado corresponde al texto anterior; si se edita, hay
    // que volver a generarlo antes de poder enviarlo.
    setAudio(null)
  }

  function handleGenerate() {
    const trimmed = text.trim()
    if (!trimmed) return
    setError(null)
    generateSpeech(trimmed, {
      onSuccess: (result) => setAudio({ contentType: result.contentType, dataBase64: result.dataBase64 }),
      onError: (err) => setError(extractErrorMessage(err)),
    })
  }

  function handleSend() {
    if (!audio) return
    sendAudio({ kind: 'audio', ...audio }, {
      onSuccess: onClose,
      onError: (err) => setError(extractErrorMessage(err)),
    })
  }

  return (
    <Dialog.Root open onOpenChange={open => { if (!open) onClose() }}>
      <Dialog.Portal>
        <Dialog.Overlay className={dialogOverlayClass} />
        <Dialog.Content className={`${dialogContentPositionClass} w-[calc(100%-2rem)] max-w-md overflow-hidden rounded-xl border border-line bg-white shadow-xl dark:bg-surface`}>
        <div className="flex items-center justify-between px-4 py-3 border-b border-line ">
          <Dialog.Title className="text-sm font-semibold text-fg ">Enviar como nota de voz</Dialog.Title>
          <button type="button"
            onClick={onClose}
            aria-label="Cerrar"
            className="text-fg-muted hover:text-gray-600 dark:hover:text-gray-300 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 space-y-3">
          <div>
            <label className="block text-xs font-medium text-fg-muted mb-1">
              Texto a convertir en audio
            </label>
            <textarea
              value={text}
              onChange={(e) => handleTextChange(e.target.value)}
              rows={4}
              autoFocus
              className="w-full text-sm bg-subtle dark:bg-surface-raised text-fg border border-line rounded-lg px-3 py-2 outline-none focus:ring-2 focus:ring-accent/60 focus:border-transparent resize-none"
            />
            <p className="text-[11px] text-fg-muted mt-1">
              Ajusta abreviaturas o números (ej. "min." → "minutos") para que se escuche natural.
            </p>
          </div>

          {error && <p className="text-xs text-red-500 dark:text-red-400">{error}</p>}

          {!ttsReady && (
            <IntegrationNotice
              message="ElevenLabs no está conectado: no se pueden generar audios con la voz del negocio."
              anchor="voz"
              canConnect={can(me, 'settings.manage')}
              tone="warning"
            />
          )}
          {audio ? (
            <AudioPlayer autoPlay src={`data:${audio.contentType};base64,${audio.dataBase64}`} className="w-full" ariaLabel="Vista previa de audio generado" />
          ) : (
            <button
              type="button"
              onClick={handleGenerate}
              disabled={isGenerating || !text.trim() || !ttsReady}
              className="w-full py-2 text-sm font-medium text-white bg-gray-600 hover:bg-gray-700 disabled:opacity-50 rounded-lg transition-colors flex items-center justify-center gap-1.5"
            >
              {isGenerating ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Mic className="w-3.5 h-3.5" />}
              Generar audio
            </button>
          )}
        </div>

        <div className="flex border-t border-line ">
          <button type="button"
            onClick={onClose}
            className="flex-1 py-2.5 text-sm font-medium text-gray-600 dark:text-gray-300 hover:bg-subtle dark:hover:bg-surface-raised transition-colors"
          >
            Cancelar
          </button>
          <button type="button"
            onClick={handleSend}
            disabled={!audio || isSending}
            className="flex-1 py-2.5 text-sm font-medium text-white bg-accent hover:bg-accent-strong disabled:opacity-50 transition-colors flex items-center justify-center gap-1.5 border-l border-line "
          >
            {isSending && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
            Enviar audio
          </button>
        </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
