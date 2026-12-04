import { FileAudio, FileText, Image, Video } from 'lucide-react'
import type { Chat } from '../../leads/types'
import type { MessageTemplate, TemplateAttachment } from '../../templates/types'
import type { renderInteractiveConfig } from '../../templates/public/templates'
import type { MessageType } from '../../whatsapp/types'

/** Lo que el diálogo de envío ya resolvió y sus piezas solo muestran. */
export interface TemplateSendView {
  chat: Chat;
  template: MessageTemplate;
  text: string;
  isOfficial: boolean;
  isInteractive: boolean;
  interactiveConfig: ReturnType<typeof renderInteractiveConfig>;
  attachments: TemplateAttachment[];
  /** Adjunto que lleva el texto como caption; -1 si el texto va aparte. */
  captionAttachmentIndex: number;
  stepCount: number;
}

export function interactiveParts(config: TemplateSendView['interactiveConfig']) {
  return {
    title: config.header?.text ?? "",
    footer: config.footer?.text ?? "",
    buttons: config.action?.buttons ?? [],
    sections: config.action?.sections ?? [],
  };
}

export interface OpenMedia {
  src: string;
  kind: "image" | "video";
  alt: string;
}

export function attachmentKind(attachment: TemplateAttachment) {
  if (attachment.content_type.startsWith("image/")) return "Imagen";
  if (attachment.content_type.startsWith("video/")) return "Video";
  if (attachment.content_type.startsWith("audio/")) return "Audio";
  return "Documento";
}

export function attachmentIcon(attachment: TemplateAttachment) {
  if (attachment.content_type.startsWith("image/")) return Image;
  if (attachment.content_type.startsWith("video/")) return Video;
  if (attachment.content_type.startsWith("audio/")) return FileAudio;
  return FileText;
}

export function attachmentMessageType(attachment: TemplateAttachment): MessageType {
  if (attachment.content_type.startsWith("image/")) return "image";
  if (attachment.content_type.startsWith("video/")) return "video";
  if (attachment.content_type.startsWith("audio/")) return "audio";
  return "document";
}
