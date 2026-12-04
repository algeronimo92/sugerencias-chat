import { avatarInitial } from '../../leads/public/chat'
import { resolveMediaUrl } from '../../whatsapp/public/message'
import { AttachmentBubble, RichMessage } from './TemplateSendBubbles'
import { interactiveParts, type OpenMedia, type TemplateSendView } from './templateSendView'

/** Cómo lo verá el contacto en WhatsApp, aproximado. */
export function TemplateWhatsAppPreview({ view, onOpenMedia }: { view: TemplateSendView; onOpenMedia: (media: OpenMedia) => void }) {
  const { chat, template, text, isOfficial, isInteractive, interactiveConfig, attachments, captionAttachmentIndex, stepCount } = view
  const { title: interactiveTitle, footer: interactiveFooter, buttons: interactiveButtons, sections: interactiveSections } =
    interactiveParts(interactiveConfig)
  return (
  <section className="flex min-h-105 flex-col border-t border-wa-border bg-thread dark:border-wa-border-dark lg:min-h-0 lg:border-l lg:border-t-0">
    <div className="flex items-center gap-2 bg-wa-head px-4 py-3 dark:bg-wa-head-dark">
      <span className="flex h-8 w-8 items-center justify-center rounded-full bg-wa-primary text-xs font-semibold text-white">
        {avatarInitial(chat)}
      </span>
      <div className="min-w-0">
        <p className="truncate text-sm font-semibold text-gray-800 dark:text-wa-text-dark">
          {chat.name || chat.phone || "Contacto"}
        </p>
        <p className="text-[10px] text-wa-muted dark:text-wa-muted-dark">
          Vista aproximada en WhatsApp
        </p>
      </div>
    </div>
    <div className="flex-1 space-y-2 overflow-y-auto p-4">
      {isInteractive ? (
        <>
          <div className="ml-auto w-full max-w-[88%] overflow-hidden rounded-xl rounded-tr-sm bg-bubble-out text-sm text-wa-text shadow-sm dark:text-wa-text-dark">
            <div className="px-3 py-2">
              {interactiveTitle && (
                <p className="font-semibold">{interactiveTitle}</p>
              )}
              <p className="mt-1 whitespace-pre-wrap wrap-break-word">
                <RichMessage text={text} />
              </p>
              {interactiveFooter && (
                <p className="mt-2 text-[10px] text-wa-muted dark:text-wa-muted-dark">
                  {interactiveFooter}
                </p>
              )}
            </div>
            {template.interactive_type === "button" ? (
              interactiveButtons.map((button, index) => (
                <div
                  key={index}
                  className="border-t border-green-200 px-3 py-2 text-center text-xs font-semibold text-blue-600 dark:border-green-900 dark:text-blue-400"
                >
                  {button.reply.title}
                </div>
              ))
            ) : (
              <div className="border-t border-green-200 px-3 py-2 text-center text-xs font-semibold text-blue-600 dark:border-green-900 dark:text-blue-400">
                {interactiveConfig.action?.button}
              </div>
            )}
          </div>
          {template.interactive_type === "list" && (
            <div className="ml-auto w-full max-w-[88%] rounded-xl bg-white p-3 shadow-lg dark:bg-wa-head-dark">
              <p className="mb-2 text-center text-xs font-semibold text-gray-700 dark:text-wa-text-dark">
                Vista de la lista
              </p>
              {interactiveSections.map(
                (section, sectionIndex) => (
                  <div key={sectionIndex} className="mt-2">
                    <p className="text-[10px] font-semibold uppercase text-wa-muted">
                      {section.title}
                    </p>
                    {section.rows.map((row, rowIndex) => (
                      <div
                        key={rowIndex}
                        className="border-b border-wa-border py-2 last:border-0 dark:border-wa-border-dark"
                      >
                        <p className="text-xs font-medium text-gray-800 dark:text-wa-text-dark">
                          {row.title}
                        </p>
                        {row.description && (
                          <p className="text-[10px] text-wa-muted dark:text-wa-muted-dark">
                            {row.description}
                          </p>
                        )}
                      </div>
                    ))}
                  </div>
                ),
              )}
            </div>
          )}
        </>
      ) : (
        captionAttachmentIndex < 0 &&
        text.trim() && (
          <div className="ml-auto w-fit max-w-[88%] rounded-xl rounded-tr-sm bg-bubble-out px-3 py-2 text-sm text-wa-text shadow-sm dark:text-wa-text-dark">
            {isOfficial &&
              template.official_header_type === "text" &&
              template.official_header_text && (
                <p className="mb-1 font-semibold">
                  {template.official_header_text}
                </p>
              )}
            {isOfficial &&
              template.official_header_type === "image" &&
              template.official_header_media_url && (
                <img
                  src={
                    resolveMediaUrl(
                      template.official_header_media_url,
                    ) ?? ""
                  }
                  alt={
                    template.official_header_media_filename ??
                    "Encabezado"
                  }
                  className="mb-1.5 -mx-3 -mt-2 w-[calc(100%+1.5rem)] rounded-t-xl object-cover"
                />
              )}
            <p className="whitespace-pre-wrap wrap-break-word">
              <RichMessage text={text} />
            </p>
            {isOfficial && template.official_footer && (
              <p className="mt-1 text-[10px] text-wa-muted dark:text-wa-muted-dark">
                {template.official_footer}
              </p>
            )}
            {isOfficial && template.official_buttons.length > 0 && (
              <div className="mt-2 -mx-3 -mb-2 border-t border-green-200 dark:border-green-900">
                {template.official_buttons.map((button, index) => (
                  <div
                    key={index}
                    className="border-t border-green-200 px-3 py-1.5 text-center text-xs font-semibold text-blue-600 first:border-t-0 dark:border-green-900 dark:text-blue-400"
                  >
                    {button.text}
                  </div>
                ))}
              </div>
            )}
            <p className="mt-1 text-right text-[9px] text-wa-muted dark:text-wa-muted-dark">
              Vista previa
            </p>
          </div>
        )
      )}
      {attachments.map((attachment, index) => (
        <AttachmentBubble
          key={attachment.id}
          attachment={attachment}
          caption={
            index === captionAttachmentIndex ? text.trim() : undefined
          }
          onOpen={onOpenMedia}
        />
      ))}
      {stepCount === 0 && (
        <p className="py-20 text-center text-xs text-wa-muted">
          La plantilla no tiene contenido para mostrar.
        </p>
      )}
    </div>
  </section>
  );
}
