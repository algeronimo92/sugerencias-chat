import { MessageSquareLock, Send, X } from 'lucide-react'
import { lazy, Suspense, useEffect, useState } from 'react'
import { useActivityHold } from '../../../shared/activity'
import { useLayout } from '../../../shared/hooks/useBreakpoint'
import { VoiceRecorder } from '../../../shared/ui/VoiceRecorder'
import { extractErrorMessage } from '../../../shared/utils/errors'
import { availableNativeInteractives } from '../domain/nativeInteractive'
import type { OutboundOf } from '../domain/outbound'
import { useChatDraft } from '../draftStore'
import { useComposerLocation } from '../hooks/useComposerLocation'
import { useComposerMedia } from '../hooks/useComposerMedia'
import { useComposerTextarea } from '../hooks/useComposerTextarea'
import type { ReplyTarget } from '../hooks/useMessages'
import { useOutboundMessage } from '../hooks/useOutboundMessage'
import { useSlashTemplates } from '../hooks/useSlashTemplates'
import { SlashSuggestions } from './SlashSuggestions'
import { UploadProgressList } from './UploadProgressList'
import { useTemplateCapabilities } from '../../templates/public/useTemplates'
import type { Chat } from '../../leads/types'
import type { MessageTemplate } from '../../templates/types'
import { displayName } from '../../leads/public/chat'
import { FlowPicker, FlowStartConfirmation, type ChosenFlow } from '../../automations/public/FlowPicker'
import { AttachMenu } from './AttachMenu'
import { EmojiStickerPanel } from './EmojiStickerPanel'
import { NativeInteractiveDialog } from './NativeInteractiveDialog'
import { QuotedMessage } from './QuotedMessage'
import { TemplatePicker } from '../../templates/public/TemplatePicker'

// Diálogos que solo se abren a pedido: fuera del bundle inicial.
const CameraCaptureDialog = lazy(() => import('../../../shared/ui/CameraCaptureDialog').then(m => ({ default: m.CameraCaptureDialog })))
const ContactSendDialog = lazy(() => import('./ContactSendDialog').then(m => ({ default: m.ContactSendDialog })))
const LocationConfirmDialog = lazy(() => import('./LocationConfirmDialog').then(m => ({ default: m.LocationConfirmDialog })))
const MediaPreviewDialog = lazy(() => import('../../../shared/ui/MediaPreviewDialog').then(m => ({ default: m.MediaPreviewDialog })))

const DOCUMENT_ACCEPT = '.pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt,.zip'
const MEDIA_ACCEPT = 'image/*,video/*'
const AUDIO_ACCEPT = 'audio/*'

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onloadend = () => resolve((reader.result as string).split(',')[1] ?? '')
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(blob)
  })
}

interface Props {
  chat: Chat
  /** Mensajes ya enviados que se ofrecen para reenviar o guardar como plantilla. */
  sentMessageHistory: string[]
  /** La cita vive en el padre: la inician las burbujas del hilo y la consume
   *  el compositor, así que ninguno de los dos puede ser su dueño exclusivo. */
  replyTo: ReplyTarget | null
  onReplyChange: (replyTo: ReplyTarget | null) => void
  onQuotedJump: (messageId: number) => void
  onSwitchToNote: () => void
  onSaveTemplate: (content: string) => void
  onSendMultimediaTemplate: (template: MessageTemplate) => void
  /** El envío de texto viene del hilo: su `error` (que se muestra sobre la
   *  barra) combina los fallos de envío con los de reintento de un mensaje. */
  sendMessage: (
    message: OutboundOf<'text'>,
    options?: { onError?: (error: Error) => void },
  ) => void
  sendError: Error | null
  /** Se responde por Instagram: solo texto (plan 21 §3.6). */
  instagram?: boolean
}

/**
 * La barra de escritura del chat: texto, atajos `/` de plantillas, cita,
 * audio, adjuntos y ubicación.
 */
export function ChatComposer({
  chat,
  sentMessageHistory,
  replyTo,
  onReplyChange,
  onQuotedJump,
  onSwitchToNote,
  onSaveTemplate,
  onSendMultimediaTemplate,
  sendMessage,
  sendError,
  instagram = false,
}: Props) {
  const [draft, setDraft] = useChatDraft(chat.chat_id)
  const isMobile = useLayout() === 'mobile'
  const [isRecordingAudio, setIsRecordingAudio] = useState(false)
  const [audioError, setAudioError] = useState<string | null>(null)
  const [stickerError, setStickerError] = useState<string | null>(null)
  // Mientras se graba, la app no se recarga sola para aplicar una versión
  // nueva (ver app/pwaUpdateGuard.ts). El borrador de texto no cuenta: vive
  // en localStorage y sobrevive a la recarga.
  useActivityHold('recording', isRecordingAudio)
  const [isContactDialogOpen, setIsContactDialogOpen] = useState(false)
  const [isInteractiveDialogOpen, setIsInteractiveDialogOpen] = useState(false)
  // El flujo elegido espera confirmación; se guarda con su chat para que no
  // aparezca la pregunta en otro chat si el vendedor cambia antes de responder.
  const [chosenFlow, setChosenFlow] = useState<(ChosenFlow & { chatId: string }) | null>(null)
  const confirmingFlow = chosenFlow?.chatId === chat.chat_id ? chosenFlow : null
  const { data: capabilities } = useTemplateCapabilities()
  const canSendNativeInteractive = availableNativeInteractives(capabilities).length > 0
  const { textareaRef, insertEmoji, focus } = useComposerTextarea(draft, setDraft)

  // Audio, adjuntos, ubicación y stickers muestran su error al lado de su
  // botón: van por una instancia propia del comando, no por la del texto.
  const { mutate: send } = useOutboundMessage(chat.chat_id)
  /** La cita en curso, que consume el envío que la lee. */
  function takeReply() {
    onReplyChange(null)
    return replyTo
  }
  const media = useComposerMedia({ chatId: chat.chat_id, send, takeReply })
  const location = useComposerLocation({ chatId: chat.chat_id, send, takeReply })
  const slash = useSlashTemplates({ chat, draft, setDraft, onSendMultimediaTemplate, focus })

  // Los errores de envío son por chat: al cambiar de lead no debe quedar
  // pegado el error del anterior. El borrador también es por chat, pero se
  // conserva (draftStore) para retomarlo al volver.
  useEffect(() => {
    setAudioError(null)
    setStickerError(null)
    setIsContactDialogOpen(false)
  }, [chat.chat_id])

  // Responder desde una burbuja tiene que dejar el cursor listo para escribir.
  // La cita es un objeto nuevo en cada click, así que esto se dispara incluso
  // al responder dos veces al mismo mensaje.
  useEffect(() => {
    if (replyTo) textareaRef.current?.focus()
  }, [replyTo, textareaRef])

  function handleSend(e: React.FormEvent) {
    e.preventDefault()
    const text = draft.trim()
    if (!text) return
    setDraft('')
    onReplyChange(null)
    sendMessage({ kind: 'text', text, replyTo }, {
      // Un rechazo del backend (ventana de 24 h cerrada, lead inexistente) no
      // deja burbuja de reintento: sin devolver el texto, lo que el vendedor
      // escribió desaparece junto con el error.
      onError: () => setDraft((current) => current || text),
    })
  }

  async function handleAudioRecorded(blob: Blob) {
    setAudioError(null)
    // La cita se captura antes del await: durante la codificación el usuario
    // puede haber cancelado la respuesta o cambiado a otra.
    const target = takeReply()
    const dataBase64 = await blobToBase64(blob)
    send(
      { kind: 'audio', contentType: blob.type || 'audio/webm', dataBase64, replyTo: target },
      { onError: (err) => setAudioError(extractErrorMessage(err)) }
    )
  }

  function handleKeyDown(e: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (slash.handleKey(e)) return
    if (e.key === 'Escape' && replyTo) {
      e.preventDefault()
      onReplyChange(null)
      return
    }
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      handleSend(e)
    }
  }

  const previewItem = media.pendingMedia?.items[media.pendingMedia.activeIndex]

  return (
    <>
      <form
        onSubmit={handleSend}
        // relative: en el celular el panel de plantillas se ancla al composer.
        className="relative border-t border-line bg-surface dark:bg-surface-raised px-3 pt-3 pb-safe-3"
      >
        <div className="mb-2 flex items-center justify-between gap-3">
          {/* En el celular la franja no da para las tres cosas: mientras se
              confirma un flujo, la pregunta la ocupa entera. */}
          {!(isMobile && confirmingFlow) && (
            <span className="shrink-0 text-xs font-medium text-accent-strong dark:text-accent">{instagram ? 'Mensaje de Instagram' : 'Mensaje de WhatsApp'}</span>
          )}
          {confirmingFlow && (
            <FlowStartConfirmation chatId={chat.chat_id} flow={confirmingFlow} onClose={() => setChosenFlow(null)} />
          )}
          {!(isMobile && confirmingFlow) && (
            <button
              type="button"
              onClick={onSwitchToNote}
              className="flex shrink-0 items-center gap-1.5 rounded-md px-2 py-1 text-xs font-semibold text-warning-fg transition-colors hover:bg-warning-soft"
            >
              <MessageSquareLock className="h-3.5 w-3.5" /> Cambiar a nota interna
            </button>
          )}
        </div>
        {sendError && (
          <p className="text-xs text-danger-fg mb-2">{extractErrorMessage(sendError)}</p>
        )}
        {audioError && <p className="text-xs text-danger-fg mb-2">{audioError}</p>}
        {media.mediaError && <p className="text-xs text-danger-fg mb-2">{media.mediaError}</p>}
        <UploadProgressList uploads={media.uploads} />
        {location.locationError && <p className="text-xs text-danger-fg mb-2">{location.locationError}</p>}
        {stickerError && <p className="text-xs text-danger-fg mb-2">{stickerError}</p>}
        {replyTo && (
          <div className="mb-2 flex items-center gap-2 rounded-lg bg-surface p-2 dark:bg-subtle">
            <div className="min-w-0 flex-1">
              <QuotedMessage
                sender={replyTo.sender}
                content={replyTo.content}
                contactName={displayName(chat)}
                onJump={() => onQuotedJump(replyTo.id)}
              />
            </div>
            <button
              type="button"
              onClick={() => onReplyChange(null)}
              aria-label="Cancelar respuesta"
              title="Cancelar respuesta (Esc)"
              className="shrink-0 rounded-full p-1.5 text-fg-muted transition-colors hover:bg-black/5 hover:text-fg dark:hover:bg-white/10"
            >
              <X aria-hidden="true" className="h-4 w-4" />
            </button>
          </div>
        )}
        {/* Como WhatsApp: una sola píldora con el emoji a la izquierda y las
            herramientas a la derecha, y enviar o grabar en un círculo afuera.
            Antes eran cinco botones sueltos al lado de un cuadro que quedaba
            en ~170 px en el celular. Los botones se alinean abajo: si el texto
            crece a varias líneas, quedan a la altura de la última, como allá. */}
        <div className="flex items-end gap-2">
          <input ref={media.fileInputRef} type="file" onChange={media.fileSelected} className="hidden" />

          {!isRecordingAudio && (
            <div
              ref={slash.popoverRef}
              className="relative flex min-w-0 flex-1 items-end rounded-3xl border border-line bg-surface px-1 transition-shadow focus-within:border-line-control focus-within:ring-2 focus-within:ring-ring/25"
            >
              <SlashSuggestions
                chat={chat}
                suggestions={slash.suggestions}
                activeIndex={slash.activeIndex}
                onSelect={slash.select}
                onHover={slash.hover}
              />
              {!instagram && <div className="flex h-10 shrink-0 items-center">
                <EmojiStickerPanel
                  onInsertEmoji={insertEmoji}
                  onSelectSticker={(asset) => {
                    setStickerError(null)
                    send(
                      { kind: 'sticker', assetId: asset.id, mediaUrl: asset.media_url },
                      { onError: (err) => setStickerError(extractErrorMessage(err)) },
                    )
                  }}
                />
              </div>}
              <textarea
                ref={textareaRef}
                value={draft}
                onChange={(e) => {
                  setDraft(e.target.value)
                  slash.draftEdited()
                }}
                onKeyDown={handleKeyDown}
                onPaste={instagram ? undefined : media.paste}
                // Corto en el celular, donde el campo va a 16 px (index.css,
                // para que iOS no haga zoom) y el texto largo no entraba.
                placeholder={isMobile ? 'Mensaje' : 'Escribe un mensaje...'}
                // Nombre fijo para lectores de pantalla y pruebas: el texto
                // de ayuda cambia según el ancho y no es una etiqueta.
                aria-label="Escribe un mensaje"
                rows={1}
                className="min-w-0 flex-1 max-h-32 resize-none overflow-y-hidden bg-transparent px-1.5 py-2.5 text-sm leading-5 text-fg outline-none placeholder:text-fg-muted"
              />
              {!instagram && <div className="flex h-10 shrink-0 items-center gap-0.5">
                <AttachMenu
                  disabled={location.isLocating}
                  isSending={location.isLocating}
                  onSelectDocument={() => media.openFilePicker(DOCUMENT_ACCEPT)}
                  onSelectCamera={media.openCamera}
                  onSelectMedia={() => media.openFilePicker(MEDIA_ACCEPT, true)}
                  onSelectAudio={() => media.openFilePicker(AUDIO_ACCEPT)}
                  onSelectContact={() => setIsContactDialogOpen(true)}
                  onSelectLocation={location.locate}
                  onSelectInteractive={canSendNativeInteractive ? () => setIsInteractiveDialogOpen(true) : undefined}
                />
                {/* En el celular, mientras se escribe, plantillas y flujo se
                    esconden para darle ancho al texto (como WhatsApp esconde
                    la cámara); "/" sigue abriendo las respuestas rápidas. */}
                {!(isMobile && draft.trim()) && (
                  <>
                    <TemplatePicker
                      chat={chat}
                      sentMessages={sentMessageHistory}
                      onSaveHistory={onSaveTemplate}
                      onSendMultimedia={onSendMultimediaTemplate}
                      onSelect={(text) => setDraft((current) => current ? `${current}${/\s$/.test(current) ? '' : '\n'}${text}` : text)}
                    />
                    {/* Iniciar flujo, separado de Plantillas por una línea y
                        con su propio color: ya hubo quien lanzó un flujo
                        creyendo que mandaba una plantilla (ver FlowPicker). */}
                    <span className="mx-0.5 h-5 w-px shrink-0 bg-line" aria-hidden="true" />
                    <FlowPicker chatId={chat.chat_id} onChoose={(flow) => setChosenFlow({ ...flow, chatId: chat.chat_id })} />
                  </>
                )}
              </div>}
            </div>
          )}

          {/* En Instagram no hay notas de voz: siempre el botón de enviar. */}
          {(draft.trim() || instagram) && !isRecordingAudio ? (
            <button
              type="submit"
              aria-label="Enviar mensaje"
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-accent-fill text-on-accent outline-none transition-colors hover:bg-[color-mix(in_srgb,var(--accent-fill),#000_8%)] focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-surface"
            >
              <Send className="h-4.5 w-4.5" />
            </button>
          ) : (
            <VoiceRecorder
              disabled={location.isLocating}
              onRecorded={handleAudioRecorded}
              onError={setAudioError}
              onRecordingChange={setIsRecordingAudio}
            />
          )}
        </div>
      </form>

      <Suspense fallback={null}>
        {location.pendingLocation && (
          <LocationConfirmDialog
            latitude={location.pendingLocation.latitude}
            longitude={location.pendingLocation.longitude}
            isSending={false}
            onConfirm={location.confirm}
            onCancel={location.cancel}
          />
        )}

        {media.isCameraOpen && (
          <CameraCaptureDialog onCapture={media.cameraCaptured} onClose={media.closeCamera} />
        )}

        {isInteractiveDialogOpen && capabilities && (
          <NativeInteractiveDialog
            chatId={chat.chat_id}
            capabilities={capabilities}
            replyTo={replyTo}
            onSent={() => onReplyChange(null)}
            onClose={() => setIsInteractiveDialogOpen(false)}
          />
        )}

        {isContactDialogOpen && (
          <ContactSendDialog
            chatId={chat.chat_id}
            targetName={displayName(chat)}
            replyTo={replyTo}
            onSent={() => onReplyChange(null)}
            onClose={() => setIsContactDialogOpen(false)}
          />
        )}

        {media.pendingMedia && previewItem && (
          <MediaPreviewDialog
            previewUrl={previewItem.previewUrl}
            kind={previewItem.kind}
            filename={previewItem.file.name}
            contentType={previewItem.file.type}
            fileSize={previewItem.file.size}
            thumbnails={media.pendingMedia.items.length > 1
              ? media.pendingMedia.items.map((item) => ({ previewUrl: item.previewUrl, kind: item.kind }))
              : undefined}
            activeIndex={media.pendingMedia.activeIndex}
            onSelectThumbnail={media.selectPendingItem}
            onRemoveThumbnail={media.removePendingItem}
            isSending={media.isSendingMedia}
            onSend={media.confirmPreview}
            onCropped={media.applyCropped}
            onClose={media.closePreview}
          />
        )}
      </Suspense>
    </>
  )
}
