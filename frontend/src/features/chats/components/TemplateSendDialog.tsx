import { AlertTriangle, BadgeCheck, CheckCircle2, Loader2, MessageSquareText, Send, X } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { MediaLightbox } from '../../../shared/ui/MediaLightbox'
import { extractErrorMessage } from '../../../shared/utils/errors'
import { useOutboundMessage } from '../hooks/useOutboundMessage'
import type { OptimisticMessageDraft } from '../types'
import { useTemplateCapabilities } from '../../templates/public/useTemplates'
import type { Chat } from '../../leads/types'
import type { MessageTemplate } from '../../templates/types'
import { renderInteractiveConfig, renderOfficialParameterValues, renderOfficialTemplate, renderTemplate, templateParameterIdentifiers } from '../../templates/public/templates'
import { attachmentMessageType, type OpenMedia, type TemplateSendView } from './templateSendView'
import { TemplateSendNotices } from './TemplateSendNotices'
import { TemplateSendSequence } from './TemplateSendSequence'
import { TemplateWhatsAppPreview } from './TemplateWhatsAppPreview'

interface Props {
  chat: Chat;
  template: MessageTemplate;
  onClose: () => void;
}


export function TemplateSendDialog({ chat, template, onClose }: Props) {
  const isOfficial = template.template_type === "official";
  const isInteractive = template.interactive_type !== "none";
  const [internalText, setInternalText] = useState(
    renderTemplate(template, chat),
  );
  const [parameters, setParameters] = useState(() =>
    renderOfficialParameterValues(template, chat),
  );
  const [openMedia, setOpenMedia] = useState<OpenMedia | null>(null);
  const send = useOutboundMessage(chat.chat_id);
  const { data: capabilities, isLoading: isLoadingCapabilities } =
    useTemplateCapabilities();
  const text = isOfficial
    ? renderOfficialTemplate(template, chat, parameters)
    : internalText;
  const parameterIdentifiers = useMemo(
    () => templateParameterIdentifiers(template.content),
    [template.content],
  );
  const interactiveConfig = useMemo(
    () => renderInteractiveConfig(template, chat),
    [template, chat],
  );
  const attachments = useMemo(
    () =>
      [...template.attachments].sort(
        (a, b) => a.position - b.position || a.id - b.id,
      ),
    [template.attachments],
  );
  const unresolvedVariables = useMemo(
    () => [
      ...new Set(
        Array.from(
          `${text}\n${isInteractive ? JSON.stringify(interactiveConfig) : ""}`.matchAll(
            /\{\{\s*([^{}]+?)\s*\}\}/g,
          ),
          (match) => match[1],
        ),
      ),
    ],
    [text, interactiveConfig, isInteractive],
  );
  const captionAttachmentIndex =
    !isOfficial &&
    !isInteractive &&
    text.trim().length > 0 &&
    text.trim().length <= 1024
      ? attachments.findIndex(
          (attachment) => attachmentMessageType(attachment) !== "audio",
        )
      : -1;
  const stepCount =
    isOfficial || isInteractive
      ? 1
      : (captionAttachmentIndex >= 0 ? 0 : text.trim() ? 1 : 0) +
        attachments.length;
  const officialReady =
    !isOfficial ||
    (template.official_status === "APPROVED" &&
      capabilities?.official_sending_supported === true &&
      parameters.every((value) => value.trim()));
  const canSend =
    stepCount > 0 &&
    unresolvedVariables.length === 0 &&
    officialReady &&
    !send.isPending &&
    !isLoadingCapabilities;

  const view: TemplateSendView = {
    chat, template, text, isOfficial, isInteractive, interactiveConfig,
    attachments, captionAttachmentIndex, stepCount,
  };

  useEffect(() => {
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key !== "Escape" || send.isPending || openMedia) return;
      // Corta acá: sin esto el mismo Escape seguía hasta el listener global y
      // cerraba también el lead que quedaba detrás de la vista previa.
      event.stopPropagation();
      onClose();
    }
    window.addEventListener("keydown", handleKeyDown, true);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener("keydown", handleKeyDown, true);
    };
  }, [onClose, openMedia, send.isPending]);

  function closeDialog() {
    if (!send.isPending) onClose();
  }

  function confirmSend() {
    if (!canSend) return;
    const optimisticMessages: OptimisticMessageDraft[] =
      isOfficial || isInteractive
        ? [
            {
              content: text,
              message_type: isInteractive ? "interactive" : "template",
              // La burbuja optimista se pinta con la misma estructura de Meta
              // que devolverá el backend.
              ...(isInteractive
                ? {
                    message_subtype: template.interactive_type,
                    provider_payload: {
                      interactive: JSON.parse(JSON.stringify({
                        type: template.interactive_type,
                        ...interactiveConfig,
                        body: { text },
                      })),
                    },
                  }
                : {}),
            },
          ]
        : [
            ...(captionAttachmentIndex < 0 && text.trim()
              ? [{ content: text, message_type: "text" as const }]
              : []),
            ...attachments.map((attachment, index) => {
              const messageType = attachmentMessageType(attachment);
              return {
                content: index === captionAttachmentIndex ? text.trim() : null,
                message_type: messageType,
                payload:
                  messageType === "document"
                    ? { filename: attachment.filename }
                    : null,
                media_url: attachment.media_url,
              };
            }),
          ];
    send.mutate(
      {
        kind: 'template',
        templateId: template.id,
        text,
        parameters: isOfficial ? parameters : [],
        optimisticMessages,
      },
      { onSuccess: onClose },
    );
  }

  function handleDialogKeyDown(event: React.KeyboardEvent<HTMLDivElement>) {
    if (
      event.key !== "Enter" ||
      event.shiftKey ||
      event.nativeEvent.isComposing ||
      openMedia ||
      (event.target as HTMLElement).closest("button, a")
    )
      return;
    event.preventDefault();
    event.stopPropagation();
    confirmSend();
  }

  return (
    <>
      <div
        className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-3 backdrop-blur-[1px]"
        onMouseDown={(event) => {
          if (event.target === event.currentTarget) closeDialog();
        }}
      >
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="template-preview-title"
          onKeyDown={handleDialogKeyDown}
          className="flex max-h-[94vh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl border border-wa-border bg-white shadow-2xl dark:border-wa-border-dark dark:bg-wa-panel-dark"
        >
          <header className="flex items-center justify-between gap-4 border-b border-wa-border px-5 py-4 dark:border-wa-border-dark">
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                {isOfficial ? (
                  <BadgeCheck className="h-5 w-5 shrink-0 text-blue-600" />
                ) : (
                  <MessageSquareText className="h-5 w-5 shrink-0 text-wa-primary-strong" />
                )}
                <h2
                  id="template-preview-title"
                  className="truncate font-semibold text-wa-text dark:text-white"
                >
                  Vista previa antes de enviar
                </h2>
              </div>
              <p className="mt-0.5 truncate pl-7 text-xs text-wa-muted dark:text-wa-muted-dark">
                {template.name} ·{" "}
                {isOfficial
                  ? "Plantilla oficial Meta"
                  : isInteractive
                    ? template.interactive_type === "button"
                      ? "Mensaje con botones"
                      : "Mensaje con lista"
                    : "Plantilla interna"}{" "}
                · Para {chat.name || chat.phone || "el contacto"}
              </p>
            </div>
            <button
              type="button"
              onClick={closeDialog}
              disabled={send.isPending}
              aria-label="Cerrar vista previa"
              className="rounded-lg p-2 text-wa-muted hover:bg-wa-field hover:text-gray-600 disabled:opacity-40 dark:hover:bg-wa-head-dark dark:hover:text-wa-text-dark"
            >
              <X className="h-5 w-5" />
            </button>
          </header>

          <div className="grid min-h-0 flex-1 overflow-y-auto lg:grid-cols-[minmax(0,1fr)_minmax(340px,0.85fr)] lg:overflow-hidden">
            <section className="space-y-5 overflow-y-auto p-5">
              <div>
                <div className="mb-2 flex items-center justify-between gap-3">
                  <label
                    htmlFor="template-preview-text"
                    className="text-xs font-semibold text-gray-700 dark:text-wa-text-dark"
                  >
                    {isOfficial
                      ? "Texto oficial aprobado"
                      : isInteractive
                        ? "Descripción del mensaje interactivo"
                        : "Texto del mensaje"}
                  </label>
                  <span className="text-[10px] text-wa-muted">
                    {text.length} caracteres
                  </span>
                </div>
                <textarea
                  id="template-preview-text"
                  rows={7}
                  value={text}
                  onChange={(event) => setInternalText(event.target.value)}
                  readOnly={isOfficial}
                  disabled={send.isPending}
                  autoFocus
                  className="w-full resize-y rounded-xl border border-wa-border bg-white px-3.5 py-3 text-sm text-wa-text outline-none focus:border-transparent focus:ring-2 focus:ring-wa-primary/60 read-only:bg-wa-hover disabled:opacity-60 dark:border-wa-border-dark dark:bg-wa-head-dark dark:text-wa-text-dark dark:read-only:bg-wa-head-dark/60"
                />
                <p className="mt-1.5 text-[11px] text-wa-muted">
                  {isOfficial
                    ? "El cuerpo aprobado no puede editarse. Ajusta únicamente los valores de sus variables."
                    : "Las variables ya fueron reemplazadas. Puedes hacer ajustes solo para este envío."}
                </p>
              </div>

              {isOfficial && parameters.length > 0 && (
                <div className="grid gap-2">
                  <h3 className="text-xs font-semibold text-gray-700 dark:text-wa-text-dark">
                    Valores para este envío
                  </h3>
                  {parameters.map((value, index) => (
                    <label
                      key={index}
                      className="grid gap-1 text-xs text-wa-muted sm:grid-cols-[100px_1fr] sm:items-center"
                    >
                      <span className="truncate">{`{{${parameterIdentifiers[index] ?? index + 1}}}`}</span>
                      <input
                        value={value}
                        onChange={(event) =>
                          setParameters((current) =>
                            current.map((item, itemIndex) =>
                              itemIndex === index ? event.target.value : item,
                            ),
                          )
                        }
                        disabled={send.isPending}
                        className="rounded-lg border border-wa-border bg-white px-3 py-2 text-sm text-wa-text dark:border-wa-border-dark dark:bg-wa-head-dark dark:text-wa-text-dark"
                      />
                    </label>
                  ))}
                </div>
              )}

              <TemplateSendNotices
                view={view}
                capabilities={capabilities}
                isLoadingCapabilities={isLoadingCapabilities}
                unresolvedVariables={unresolvedVariables}
              />

              <TemplateSendSequence view={view} />

              {!isOfficial && !isInteractive && (
                <div className="flex gap-2 rounded-xl bg-green-50 px-3 py-2.5 text-xs text-green-800 dark:bg-green-950/30 dark:text-green-300">
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
                  <p>
                    {captionAttachmentIndex >= 0
                      ? "El texto se enviará dentro del primer adjunto compatible como caption. Los demás adjuntos conservarán el orden mostrado."
                      : "La secuencia se enviará en el orden mostrado. El audio y los textos de más de 1024 caracteres requieren un mensaje de texto separado."}
                  </p>
                </div>
              )}

              {send.error && (
                <div className="rounded-xl border border-red-200 bg-red-50 px-3 py-2.5 text-xs text-red-700 dark:border-red-900 dark:bg-red-950/30 dark:text-red-300">
                  {extractErrorMessage(send.error)}
                </div>
              )}
            </section>

            <TemplateWhatsAppPreview view={view} onOpenMedia={setOpenMedia} />
          </div>

          <footer className="flex flex-col-reverse gap-3 border-t border-wa-border bg-white px-5 py-3.5 dark:border-wa-border-dark dark:bg-wa-panel-dark sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-center gap-1.5 text-[11px] text-wa-muted dark:text-wa-muted-dark">
              {unresolvedVariables.length === 0 && stepCount > 0 ? (
                <CheckCircle2 className="h-4 w-4 text-wa-primary-strong" />
              ) : (
                <AlertTriangle className="h-4 w-4 text-amber-500" />
              )}
              {unresolvedVariables.length === 0 && stepCount > 0
                ? "Contenido revisado y listo para enviar"
                : "Corrige los avisos antes de enviar"}
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={closeDialog}
                disabled={send.isPending}
                className="rounded-lg px-3 py-2 text-sm font-medium text-wa-muted hover:bg-wa-field disabled:opacity-40 dark:text-wa-muted-dark dark:hover:bg-wa-head-dark"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={confirmSend}
                disabled={!canSend}
                className="flex min-w-40 items-center justify-center gap-2 rounded-lg bg-wa-primary px-4 py-2 text-sm font-semibold text-white hover:bg-wa-primary-strong disabled:cursor-not-allowed disabled:opacity-40"
              >
                {send.isPending ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Send className="h-4 w-4" />
                )}
                {send.isPending
                  ? `Encolando ${stepCount} elementos...`
                  : isOfficial
                    ? "Enviar plantilla oficial"
                    : isInteractive
                      ? template.interactive_type === "button"
                        ? "Enviar botones"
                        : "Enviar lista"
                      : `Enviar ${stepCount} elemento${stepCount === 1 ? "" : "s"}`}
              </button>
            </div>
          </footer>
        </div>
      </div>
      {openMedia && (
        <MediaLightbox
          src={openMedia.src}
          kind={openMedia.kind}
          alt={openMedia.alt}
          onClose={() => setOpenMedia(null)}
        />
      )}
    </>
  );
}
