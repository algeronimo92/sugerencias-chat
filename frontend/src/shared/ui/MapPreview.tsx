import { MapPin } from 'lucide-react'
import { getStaticMapTile } from '../utils/staticMap'

interface Props {
  latitude: number
  longitude: number
  zoom?: number
  className?: string
}

export function MapPreview({ latitude, longitude, zoom = 16, className = '' }: Props) {
  const { url, markerXPercent, markerYPercent } = getStaticMapTile(latitude, longitude, zoom)

  return (
    <div className={`relative aspect-square overflow-hidden bg-subtle dark:bg-surface-raised ${className}`}>
      <img src={url} alt="Vista previa del mapa" className="w-full h-full object-cover" loading="lazy" />
      <MapPin
        className="absolute w-7 h-7 text-danger-fg drop-shadow-md -translate-x-1/2 -translate-y-full pointer-events-none"
        style={{ left: `${markerXPercent}%`, top: `${markerYPercent}%` }}
        fill="currentColor"
      />
      <span className="absolute bottom-0.5 right-1 text-xs leading-none text-fg-muted dark:text-fg bg-white/70 dark:bg-black/50 px-1 py-0.5 rounded">
        © OpenStreetMap
      </span>
    </div>
  )
}
