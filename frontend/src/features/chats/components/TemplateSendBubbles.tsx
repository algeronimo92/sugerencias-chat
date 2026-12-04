import { FileText, Maximize2 } from 'lucide-react'
import { AudioPlayer, VideoPlayer } from '../../../shared/ui/MediaPlayer'
import type { TemplateAttachment } from '../../templates/types'
import { parseRichText, resolveMediaUrl } from '../../whatsapp/public/message'
import { attachmentIcon, attachmentKind, type OpenMedia } from './templateSendView'

export function RichMessage({ text }: { text: string }) {
  return (
    <>
      {parseRichText(text).map((segment, index) => {
        if (segment.type === "link")
          return (
            <span
              key={index}
              className="break-all text-blue-600 underline dark:text-blue-400"
            >
              {segment.text}
            </span>
          );
        if (segment.type === "bold")
          return <strong key={index}>{segment.text}</strong>;
        if (segment.type === "italic")
          return <em key={index}>{segment.text}</em>;
        if (segment.type === "strike")
          return (
            <span key={index} className="line-through">
              {segment.text}
            </span>
          );
        if (segment.type === "code")
          return (
            <code
              key={index}
              className="rounded bg-black/10 px-1 py-0.5 font-mono text-[0.9em] dark:bg-white/10"
            >
              {segment.text}
            </code>
          );
        return <span key={index}>{segment.text}</span>;
      })}
    </>
  );
}

export function AttachmentBubble({
  attachment,
  caption,
  onOpen,
}: {
  attachment: TemplateAttachment;
  caption?: string;
  onOpen: (media: OpenMedia) => void;
}) {
  const url = resolveMediaUrl(attachment.media_url) ?? "";
  const kind = attachmentKind(attachment);
  const Icon = attachmentIcon(attachment);
  const isImage = attachment.content_type.startsWith("image/");
  const isVideo = attachment.content_type.startsWith("video/");
  const isAudio = attachment.content_type.startsWith("audio/");

  return (
    <div className="ml-auto w-fit max-w-[88%] rounded-xl rounded-tr-sm bg-bubble-out p-1.5 text-wa-text shadow-sm dark:text-wa-text-dark">
      {isImage && (
        <button
          type="button"
          onClick={() =>
            onOpen({ src: url, kind: "image", alt: attachment.filename })
          }
          className="group relative block overflow-hidden rounded-lg"
        >
          <img
            src={url}
            alt={attachment.filename}
            className="max-h-64 w-full min-w-52 object-cover"
          />
          <span className="absolute right-2 top-2 flex h-7 w-7 items-center justify-center rounded-full bg-black/50 text-white opacity-0 transition-opacity group-hover:opacity-100">
            <Maximize2 className="h-3.5 w-3.5" />
          </span>
        </button>
      )}
      {isVideo && (
        <VideoPlayer
          src={url}
          className="h-64 min-w-52 w-full"
          onExpand={() =>
            onOpen({ src: url, kind: "video", alt: attachment.filename })
          }
        />
      )}
      {isAudio && (
        <AudioPlayer src={url} variant="bubble" className="min-w-64" />
      )}
      {!isImage && !isVideo && !isAudio && (
        <a
          href={url}
          target="_blank"
          rel="noreferrer"
          className="flex min-w-64 items-center gap-3 rounded-lg bg-white/60 px-3 py-3 hover:bg-white/80 dark:bg-black/20 dark:hover:bg-black/30"
        >
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-violet-600 text-white">
            <FileText className="h-5 w-5" />
          </span>
          <span className="min-w-0">
            <span className="block truncate text-sm font-medium">
              {attachment.filename}
            </span>
            <span className="block text-[10px] uppercase text-wa-muted dark:text-wa-muted-dark">
              {kind} · Abrir archivo
            </span>
          </span>
        </a>
      )}
      {(isImage || isVideo || isAudio) && (
        <div className="flex items-center gap-1.5 px-1.5 pb-0.5 pt-1.5 text-[11px] text-gray-700 dark:text-gray-300">
          <Icon className="h-3 w-3 shrink-0" />
          <span className="truncate">{attachment.filename}</span>
        </div>
      )}
      {caption && (
        <p className="whitespace-pre-wrap wrap-break-word px-1.5 pb-0.5 pt-1 text-sm">
          <RichMessage text={caption} />
        </p>
      )}
      <div className="px-1.5 text-right text-[9px] text-wa-muted dark:text-wa-muted-dark">
        Vista previa
      </div>
    </div>
  );
}
