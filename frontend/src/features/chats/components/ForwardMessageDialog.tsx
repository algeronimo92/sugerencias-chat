import { Check, Forward, Loader2, Search, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { Button } from '../../../shared/ui/Button'
import { DialogPrimitive as Dialog, dialogContentPositionClass, dialogOverlayClass } from '../../../shared/ui/Dialog'
import { extractErrorMessage } from '../../../shared/utils/errors'
import { useForwardMessages } from '../hooks/useMessages'
import { useInfiniteChats } from '../../leads/public/queries'
import type { Chat } from '../../leads/types'
import { EMPTY_CHAT_FILTERS } from '../../leads/types'
import { avatarInitial, displayName, displayPhone } from '../../leads/public/chat'

// Mismo tope que valida el backend: WhatsApp también limita a cuántos chats se
// puede reenviar de una vez, para que no se use como lista de difusión.
const MAX_TARGETS = 5

interface Props {
  /** Chat de origen de los mensajes. */
  chatId: string
  /** Mensajes a reenviar, en el orden en que están en el hilo. */
  messageIds: number[]
  onClose: () => void
  /** Se llama solo si el reenvío salió: cierra el modo selección del hilo. */
  onForwarded?: () => void
}

/** Selector de leads destino para reenviar mensajes, como la pantalla de
 * "Reenviar a..." de WhatsApp: se buscan leads, se tildan varios y se manda. */
export function ForwardMessageDialog({ chatId, messageIds, onClose, onForwarded }: Props) {
  const [search, setSearch] = useState('')
  const [debouncedSearch, setDebouncedSearch] = useState('')
  const [selected, setSelected] = useState<Chat[]>([])
  const { mutate: forwardMessages, isPending } = useForwardMessages(chatId)

  useEffect(() => {
    const timeout = setTimeout(() => setDebouncedSearch(search.trim()), 300)
    return () => clearTimeout(timeout)
  }, [search])

  const { data, isLoading, hasNextPage, isFetchingNextPage, fetchNextPage } =
    useInfiniteChats(debouncedSearch, EMPTY_CHAT_FILTERS)
  const chats = data?.pages.flatMap(page => page.items) ?? []

  function toggle(chat: Chat) {
    const isSelected = selected.some(item => item.chat_id === chat.chat_id)
    // El aviso sale del handler y no del updater: React puede ejecutar un
    // updater dos veces, y el toast salía repetido.
    if (!isSelected && selected.length >= MAX_TARGETS) {
      toast.error(`Puedes reenviar hasta ${MAX_TARGETS} chats a la vez`)
      return
    }
    setSelected(current => (
      current.some(item => item.chat_id === chat.chat_id)
        ? current.filter(item => item.chat_id !== chat.chat_id)
        : current.length >= MAX_TARGETS ? current : [...current, chat]
    ))
  }

  function submit() {
    if (!selected.length || isPending) return
    forwardMessages(
      { messageIds, targetChatIds: selected.map(chat => chat.chat_id) },
      {
        onSuccess: result => {
          const destino = result.forwarded_chats === 1
            ? displayName(selected[0])
            : `${result.forwarded_chats} chats`
          toast.success(`Reenviado a ${destino}`, {
            description: result.skipped_messages > 0
              ? `${result.skipped_messages} mensaje(s) no se pudieron reenviar por su tipo`
              : undefined,
          })
          onForwarded?.()
          onClose()
        },
        onError: error => toast.error(extractErrorMessage(error)),
      },
    )
  }

  return (
    <Dialog.Root open onOpenChange={open => { if (!open && !isPending) onClose() }}>
      <Dialog.Portal>
        <Dialog.Overlay className={dialogOverlayClass} />
        <Dialog.Content className={`${dialogContentPositionClass} flex h-[85vh] max-h-[42rem] w-[calc(100%-2rem)] max-w-md flex-col overflow-hidden rounded-xl bg-white shadow-2xl dark:bg-surface`}>
          <div className="flex items-center justify-between gap-3 border-b border-line px-4 py-3 ">
            <div className="flex min-w-0 items-center gap-2">
              <Forward aria-hidden="true" className="h-5 w-5 shrink-0 text-accent-strong dark:text-accent" />
              <div className="min-w-0">
                <Dialog.Title className="truncate text-sm font-semibold text-fg ">
                  Reenviar a...
                </Dialog.Title>
                <p className="text-xs text-fg-muted ">
                  {messageIds.length === 1 ? '1 mensaje' : `${messageIds.length} mensajes`}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              disabled={isPending}
              aria-label="Cerrar"
              className="rounded-md p-1.5 text-fg-muted hover:bg-subtle disabled:opacity-50 dark:hover:bg-surface-raised"
            >
              <X className="h-5 w-5" />
            </button>
          </div>

          <div className="border-b border-line p-3 ">
            <div className="relative">
              <Search aria-hidden="true" className="absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-fg-muted " />
              <input
                type="text"
                autoFocus
                value={search}
                onChange={event => setSearch(event.target.value)}
                placeholder="Buscar lead..."
                className="w-full rounded-full border border-transparent bg-subtle py-2 pl-10 pr-3 text-sm text-fg outline-none placeholder:text-fg-muted focus:ring-2 focus:ring-accent/60 "
              />
            </div>
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto">
            {isLoading ? (
              <div className="flex justify-center py-12">
                <Loader2 aria-hidden="true" className="h-5 w-5 animate-spin text-fg-muted" />
              </div>
            ) : chats.length === 0 ? (
              <p className="px-4 py-12 text-center text-sm text-fg-muted ">
                No se encontraron leads.
              </p>
            ) : (
              <ul>
                {chats.map(chat => {
                  const isSelected = selected.some(item => item.chat_id === chat.chat_id)
                  return (
                    <li key={chat.chat_id}>
                      <button
                        type="button"
                        onClick={() => toggle(chat)}
                        aria-pressed={isSelected}
                        className="flex w-full items-center gap-3 px-4 py-2.5 text-left transition-colors hover:bg-subtle "
                      >
                        <div className="relative shrink-0">
                          <div className="flex h-10 w-10 items-center justify-center rounded-full bg-gradient-to-br from-accent to-accent-strong text-xs font-semibold text-white">
                            {avatarInitial(chat)}
                          </div>
                          {isSelected && (
                            <span className="absolute -bottom-0.5 -right-0.5 flex h-4 w-4 items-center justify-center rounded-full bg-accent ring-2 ring-white dark:ring-surface">
                              <Check aria-hidden="true" className="h-2.5 w-2.5 text-white" />
                            </span>
                          )}
                        </div>
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-medium text-fg ">
                            {displayName(chat)}
                          </p>
                          <p className="truncate text-xs text-fg-muted ">
                            {displayPhone(chat)}
                          </p>
                        </div>
                      </button>
                    </li>
                  )
                })}
                {hasNextPage && (
                  <li className="p-3">
                    <button
                      type="button"
                      onClick={() => { if (!isFetchingNextPage) void fetchNextPage() }}
                      disabled={isFetchingNextPage}
                      className="mx-auto flex items-center gap-2 rounded-full bg-subtle px-3 py-1.5 text-xs font-medium text-fg-muted hover:bg-subtle disabled:cursor-wait dark:bg-surface-raised "
                    >
                      {isFetchingNextPage && <Loader2 aria-hidden="true" className="h-3.5 w-3.5 animate-spin" />}
                      {isFetchingNextPage ? 'Cargando...' : 'Cargar más leads'}
                    </button>
                  </li>
                )}
              </ul>
            )}
          </div>

          <div className="flex items-center justify-between gap-3 border-t border-line px-4 py-3 ">
            <p className="min-w-0 truncate text-xs text-fg-muted ">
              {selected.length === 0
                ? 'Elige a quién reenviar'
                : selected.map(chat => displayName(chat)).join(', ')}
            </p>
            <Button
              onClick={submit}
              disabled={!selected.length || isPending}
              aria-busy={isPending}
              className="shrink-0"
            >
              {isPending
                ? <Loader2 aria-hidden="true" className="h-4 w-4 animate-spin" />
                : <Forward aria-hidden="true" className="h-4 w-4" />}
              Reenviar{selected.length > 0 && ` (${selected.length})`}
            </Button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
