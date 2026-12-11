import { useState } from 'react'
import { extractErrorMessage } from '../../../shared/utils/errors'
import { uploadSizeError } from '../../../shared/utils/media'
import { useUploadMediaAsset } from '../queries'
import type { MediaAsset } from '../types'

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result).split(',')[1] ?? '')
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(file)
  })
}

/**
 * Subir archivos a la biblioteca, uno tras otro, con el tope de tamaño y el
 * aviso de qué se está subiendo. Lo comparten la página de la biblioteca y su
 * selector: antes solo la página subía, y quien armaba un paso «Enviar audio»
 * tenía que salir del editor para cargar el audio (2026-12-09).
 *
 * `uploadFiles` devuelve lo que llegó a subirse; si algo falla, el motivo
 * queda en `error` y no sigue con el resto.
 */
export function useLibraryUpload() {
  const upload = useUploadMediaAsset()
  const [error, setError] = useState<string | null>(null)
  const [uploadingName, setUploadingName] = useState<string | null>(null)
  // El video pesado se recomprime en el servidor y tarda más que una subida
  // normal: el aviso explica la espera.
  const [isConvertingVideo, setIsConvertingVideo] = useState(false)

  async function uploadFiles(files: File[]): Promise<MediaAsset[]> {
    setError(null)
    const oversized = files.find(file => uploadSizeError(file) != null)
    if (oversized) {
      setError(`${oversized.name} ${uploadSizeError(oversized)}`)
      return []
    }
    const uploaded: MediaAsset[] = []
    try {
      for (const file of files) {
        setUploadingName(file.name)
        setIsConvertingVideo(file.type.startsWith('video/'))
        // Uno por vez a propósito: cada archivo viaja entero en base64 dentro
        // del JSON (un video, hasta 100 MB que el servidor recomprime), y el
        // aviso dice cuál se está subiendo. En paralelo quedarían todos en
        // memoria a la vez, acá y en el servidor.
        // react-doctor-disable-next-line react-doctor/async-await-in-loop
        uploaded.push(await upload.mutateAsync({
          contentType: file.type || 'application/octet-stream',
          dataBase64: await fileToBase64(file),
          filename: file.name,
        }))
      }
    } catch (err) {
      setError(extractErrorMessage(err))
    } finally {
      setUploadingName(null)
    }
    return uploaded
  }

  return { uploadFiles, uploadingName, isConvertingVideo, error, setError }
}
