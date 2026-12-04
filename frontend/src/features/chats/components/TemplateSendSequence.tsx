import { MessageSquareText } from 'lucide-react'
import { attachmentIcon, attachmentKind, interactiveParts, type TemplateSendView } from './templateSendView'

/** Los envíos en el orden en que salen: texto, botones o lista, y cada adjunto. */
export function TemplateSendSequence({ view }: { view: TemplateSendView }) {
  const { template, text, isInteractive, interactiveConfig, attachments, captionAttachmentIndex, stepCount } = view
  const { title: interactiveTitle } = interactiveParts(interactiveConfig)
  return (
    <div>
      <div className="mb-2 flex items-center justify-between">
        <h3 className="text-xs font-semibold text-gray-700 dark:text-wa-text-dark">
          Secuencia de envío
        </h3>
        <span className="rounded-full bg-green-50 px-2 py-1 text-[10px] font-semibold text-wa-primary-strong dark:bg-green-950/50 dark:text-wa-primary">
          {stepCount} envío{stepCount === 1 ? "" : "s"}
        </span>
      </div>
      <ol className="space-y-2">
        {isInteractive ? (
          <li className="flex items-center gap-3 rounded-lg border border-wa-border px-3 py-2 dark:border-wa-border-dark">
            <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-wa-primary text-[10px] font-bold text-white">
              1
            </span>
            <MessageSquareText className="h-4 w-4 shrink-0 text-wa-primary-strong" />
            <span className="min-w-0 flex-1">
              <span className="block text-xs font-medium text-gray-800 dark:text-wa-text-dark">
                {template.interactive_type === "button"
                  ? "Mensaje con botones"
                  : "Mensaje con lista"}
              </span>
              <span className="block truncate text-[10px] text-wa-muted">
                {interactiveTitle || text}
              </span>
            </span>
          </li>
        ) : (
          captionAttachmentIndex < 0 &&
          text.trim() && (
            <li className="flex items-center gap-3 rounded-lg border border-wa-border px-3 py-2 dark:border-wa-border-dark">
              <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-wa-primary text-[10px] font-bold text-white">
                1
              </span>
              <MessageSquareText className="h-4 w-4 shrink-0 text-wa-primary-strong" />
              <span className="min-w-0 flex-1">
                <span className="block text-xs font-medium text-gray-800 dark:text-wa-text-dark">
                  Mensaje de texto
                </span>
                <span className="block truncate text-[10px] text-wa-muted">
                  {text}
                </span>
              </span>
            </li>
          )
        )}
        {attachments.map((attachment, index) => {
          const Icon = attachmentIcon(attachment);
          const number =
            index +
            (captionAttachmentIndex < 0 && text.trim() ? 2 : 1);
          const carriesCaption = index === captionAttachmentIndex;
          return (
            <li
              key={attachment.id}
              className="flex items-center gap-3 rounded-lg border border-wa-border px-3 py-2 dark:border-wa-border-dark"
            >
              <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-violet-600 text-[10px] font-bold text-white">
                {number}
              </span>
              <Icon className="h-4 w-4 shrink-0 text-violet-500" />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-xs font-medium text-gray-800 dark:text-wa-text-dark">
                  {attachment.filename}
                </span>
                <span className="block text-[10px] text-wa-muted">
                  {attachmentKind(attachment)} ·{" "}
                  {carriesCaption
                    ? "incluye el texto como caption"
                    : attachment.content_type}
                </span>
              </span>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
