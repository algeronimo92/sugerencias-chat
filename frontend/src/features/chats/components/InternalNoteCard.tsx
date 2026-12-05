import { Check, Loader2, MessageSquareLock, Pencil, Trash2, X } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { ConfirmDialog } from '../../../shared/ui/ConfirmDialog'
import { extractErrorMessage } from '../../../shared/utils/errors'
import { useDeleteInternalNote, useUpdateInternalNote } from '../hooks/useInternalNotes'
import type { InternalNote } from '../types'
import { formatMessageTime } from '../../whatsapp/public/message'
interface Props {
  chatId: string
  note: InternalNote
  canManage: boolean
}

function escapeRegex(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function NoteContent({ note }: { note: InternalNote }) {
  if (!note.mentions.length) return <>{note.content}</>
  const names = note.mentions.map(mention => mention.user_name).sort((a, b) => b.length - a.length)
  const regex = new RegExp(`(@(?:${names.map(escapeRegex).join('|')}))`, 'gi')
  const mentionedNames = new Set(names.map(name => name.toLowerCase()))
  return <>{note.content.split(regex).map((part, index) =>
    part.startsWith('@') && mentionedNames.has(part.slice(1).toLowerCase())
      ? <span key={index} className="rounded bg-violet-100 px-1 font-semibold text-violet-700 dark:bg-violet-950/70 dark:text-violet-300">{part}</span>
      : <span key={index}>{part}</span>
  )}</>
}

export function InternalNoteCard({ chatId, note, canManage }: Props) {
  const update = useUpdateInternalNote(chatId)
  const remove = useDeleteInternalNote(chatId)
  const [editing, setEditing] = useState(false)
  const [content, setContent] = useState(note.content)

  function save() {
    const text = content.trim()
    if (!text || update.isPending) return
    update.mutate(
      { id: note.id, content: text, mentionedUserIds: note.mentions.map(mention => mention.user_id) },
      { onSuccess: () => { setEditing(false); toast.success('Nota actualizada') } },
    )
  }

  function deleteNote() {
    remove.mutate(note.id, {
      onSuccess: () => toast.success('Nota eliminada'),
      onError: error => toast.error(extractErrorMessage(error)),
    })
  }

  return (
    <div className="flex justify-center py-1">
      <article className="w-full max-w-[85%] rounded-xl border border-warning/30 bg-warning-soft px-3.5 py-3 text-sm text-warning-fg shadow-sm dark:border-warning/40">
        <header className="mb-2 flex items-start justify-between gap-3">
          <div className="flex min-w-0 items-center gap-2">
            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-warning-soft text-warning-fg"><MessageSquareLock className="h-3.5 w-3.5" /></span>
            <div className="min-w-0">
              <p className="truncate text-xs font-semibold">{note.author_name}</p>
              <p className="text-xs font-medium uppercase tracking-wide text-warning-fg/70 dark:text-warning-fg/80">Nota interna · Solo equipo</p>
            </div>
          </div>
          {canManage && !editing && (
            <div className="flex shrink-0 items-center gap-0.5">
              <button type="button" onClick={() => { setContent(note.content); setEditing(true) }} title="Editar nota" aria-label="Editar nota" className="rounded p-1 text-warning-fg/60 hover:bg-warning-soft hover:text-warning-fg dark:text-warning-fg/70"><Pencil className="h-3.5 w-3.5" /></button>
              <ConfirmDialog
                title="Eliminar nota interna"
                description="Esta nota dejará de estar disponible para el equipo. Esta acción no se puede deshacer."
                confirmLabel="Eliminar nota"
                disabled={remove.isPending}
                onConfirm={deleteNote}
              >
                <button type="button" disabled={remove.isPending} aria-busy={remove.isPending} aria-label="Eliminar nota" title={remove.isPending ? 'Eliminando nota…' : 'Eliminar nota'} className="rounded p-1 text-danger-fg/70 hover:bg-danger-soft hover:text-danger-fg disabled:cursor-wait disabled:opacity-60 dark:text-danger-fg/80">{remove.isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Trash2 className="h-3.5 w-3.5" />}</button>
              </ConfirmDialog>
            </div>
          )}
        </header>

        {editing ? (
          <div>
            <textarea autoFocus value={content} maxLength={5000} rows={3} onChange={event => setContent(event.target.value)} className="w-full resize-y rounded-lg border border-warning/30 bg-surface px-3 py-2 text-sm text-fg outline-none focus:ring-2 focus:ring-warning dark:border-warning/40 " />
            {update.error && <p className="mt-1 text-xs text-danger-fg">{extractErrorMessage(update.error)}</p>}
            <div className="mt-2 flex justify-end gap-1.5">
              <button type="button" onClick={() => setEditing(false)} className="flex items-center gap-1 rounded-md px-2 py-1 text-xs text-warning-fg hover:bg-warning-soft"><X className="h-3.5 w-3.5" />Cancelar</button>
              <button type="button" onClick={save} disabled={!content.trim() || update.isPending} className="flex items-center gap-1 rounded-md bg-warning px-2 py-1 text-xs font-medium text-white hover:bg-warning/90 disabled:opacity-40 dark:text-canvas">{update.isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />}Guardar</button>
            </div>
          </div>
        ) : (
          <p className="whitespace-pre-wrap break-words leading-relaxed"><NoteContent note={note} /></p>
        )}

        <footer className="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs text-warning-fg/60 dark:text-warning-fg/70">
          <span>{note.mentions.length > 0 ? `Mencionó a ${note.mentions.map(item => item.user_name).join(', ')}` : 'Sin menciones'}</span>
          <span>{note.is_edited && 'Editada · '}{formatMessageTime(note.updated_at)}</span>
        </footer>
      </article>
    </div>
  )
}
