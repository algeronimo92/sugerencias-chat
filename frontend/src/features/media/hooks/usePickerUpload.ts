import { useRef, useState, type DragEvent } from 'react'
import { toast } from 'sonner'
import { useCan } from '../../../shared/permissions'
import { fileKind, MEDIA_KIND_UPLOAD, mediaAssetKind } from '../domain/assets'
import type { MediaAsset, MediaAssetKind } from '../types'
import { useLibraryUpload } from './useLibraryUpload'

/**
 * Subir desde el selector de la biblioteca: con el botón o soltando el archivo
 * sobre la ventana. Lo subido se elige al terminar: quien lo sube acá es
 * porque lo quiere usar, no para volver a buscarlo en la lista.
 */
export function usePickerUpload({ onlyKind, canSelect, onSelect }: {
  onlyKind: MediaAssetKind | undefined
  canSelect: boolean
  onSelect: (asset: MediaAsset) => void
}) {
  const { uploadFiles, uploadingName, isConvertingVideo, error, setError } = useLibraryUpload()
  const canUpload = useCan()('media_library.manage') && canSelect
  const { one } = MEDIA_KIND_UPLOAD[onlyKind ?? '']
  const [dragging, setDragging] = useState(false)
  // Los hijos también disparan enter/leave: se cuenta la profundidad para que
  // el aviso no parpadee al pasar el archivo por encima de una tarjeta.
  const dragDepth = useRef(0)

  /** Por qué no se puede subir lo que se eligió, o null. */
  function rejection(files: File[]): string | null {
    if (files.length > 1) return 'Sube un archivo a la vez: aquí se elige uno.'
    if (onlyKind && fileKind(files[0]) !== onlyKind) return `«${files[0].name}» no es ${one}. Aquí solo se puede elegir ${one}.`
    return null
  }

  async function uploadAndSelect(files: File[]) {
    if (!canUpload || uploadingName || files.length === 0) return
    const problem = rejection(files)
    if (problem) return setError(problem)
    const [asset] = await uploadFiles(files)
    if (!asset) return
    if (onlyKind && mediaAssetKind(asset) !== onlyKind) return setError(`«${asset.filename}» quedó en la biblioteca, pero no es ${one}.`)
    toast.success(`«${asset.filename}» se subió a la biblioteca`)
    onSelect(asset)
  }

  // Sin permiso para subir igual se ataja el archivo: si no, el navegador lo
  // abre y se pierde el editor que hay detrás.
  const dropHandlers = {
    onDragEnter: (event: DragEvent) => {
      if (!event.dataTransfer.types.includes('Files')) return
      event.preventDefault()
      dragDepth.current += 1
      if (canUpload) setDragging(true)
    },
    onDragOver: (event: DragEvent) => {
      if (!event.dataTransfer.types.includes('Files')) return
      event.preventDefault()
      event.dataTransfer.dropEffect = canUpload ? 'copy' : 'none'
    },
    onDragLeave: () => {
      dragDepth.current = Math.max(0, dragDepth.current - 1)
      if (dragDepth.current === 0) setDragging(false)
    },
    onDrop: (event: DragEvent) => {
      event.preventDefault()
      dragDepth.current = 0
      setDragging(false)
      void uploadAndSelect(Array.from(event.dataTransfer.files))
    },
  }

  return { canUpload, dragging, dropHandlers, uploadAndSelect, uploadingName, isConvertingVideo, error }
}

export type PickerUpload = ReturnType<typeof usePickerUpload>
